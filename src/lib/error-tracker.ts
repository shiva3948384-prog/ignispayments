// Error-tracking adapter seam.
//
// The application must never be *required* to have an external error-tracking
// backend. This module defines the seam an integration plugs into, so enabling
// one is a config change rather than a refactor, and so every captured error is
// guaranteed to be sanitized and never to throw.
//
// Design rules:
//   * the default sink is a no-op (nothing leaves the process);
//   * a registered sink only ever receives `sanitize()`-ed fields — never a raw
//     error message, request body, IP, email, key, mnemonic or token;
//   * capture never throws, even if the sink does;
//   * the sink is process-local and is only set by an operator/explicit wiring,
//     never by untrusted input.
//
// Activation (operator-gated — see docs/security/ERROR_TRACKING_REQUIREMENTS.md):
// set `ERROR_TRACKING_DSN` (a Sentry-compatible DSN, also accepted by GlitchTip)
// as a Worker secret. Optional: `ERROR_TRACKING_ENABLED` ("false" is a kill
// switch), `ERROR_TRACKING_ENVIRONMENT`, `ERROR_TRACKING_RELEASE`. With no DSN
// the sink stays a no-op, so shipping this code sends nothing.

import { logEvent, sanitize } from "./log";

export type ErrorContext = Record<string, unknown>;

/** One sanitized stack frame: a function name and a file:line:col location. */
export interface ErrorFrame {
  function?: string;
  filename: string;
  lineno?: number;
  colno?: number;
}

/** A sink receives a sanitized event. Implementations must not throw. */
export interface ErrorSink {
  capture(event: {
    message: string;
    name: string;
    requestId?: string;
    context: Record<string, unknown>;
    /** Sanitized stack frames, innermost first. */
    stack?: ErrorFrame[];
  }): void | Promise<void>;
}

/** Default sink: intentionally drops the event (nothing is sent anywhere). */
class NullSink implements ErrorSink {
  capture(): void {
    /* no-op by design */
  }
}

let sink: ErrorSink = new NullSink();

/**
 * Register (or clear, with `null`) the process-local sink. Intended to be called
 * once at startup by wiring code. It never enables a network client by itself.
 */
export function setErrorSink(next: ErrorSink | null): void {
  sink = next ?? new NullSink();
}

/** True when a real sink is installed (used by diagnostics/tests). */
export function hasErrorSink(): boolean {
  return !(sink instanceof NullSink);
}

/**
 * Scrub an error message before it is logged or forwarded. An error message can
 * carry a user's email, a wallet address, or a bearer token that some upstream
 * library interpolated into the string. We keep the *shape* (so grouping still
 * works) but mask those classes.
 */
function scrubMessage(input: string): string {
  let text = input.slice(0, 200);
  // Email addresses.
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted-email]");
  // Long hex blobs (wallet addresses, hashes, private keys).
  text = text.replace(/\b[A-Fa-f0-9]{24,}\b/g, "[redacted-hex]");
  // Long opaque tokens (API keys, JWTs without dots, base64url secrets).
  text = text.replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted-token]");
  return text;
}

const MAX_STACK_FRAMES = 25;

/**
 * Reduce a stack-frame fragment to a safe string: mask anything that looks like
 * an email or a long token. A frame is normally just `function (file:line:col)`,
 * but we never assume that, so the same class-based scrubbing applies.
 */
function scrubFrameText(input: string): string {
  let text = input.slice(0, 300);
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted-email]");
  text = text.replace(/\b[A-Fa-f0-9]{40,}\b/g, "[redacted-hex]");
  text = text.replace(/\b[A-Za-z0-9_-]{48,}\b/g, "[redacted-token]");
  return text;
}

/**
 * Turn a frame path into a project-relative one, so the absolute build path
 * (which can contain the machine's home directory / account name) never leaves
 * the process. Unknown absolute paths are returned unchanged.
 */
function normalizeFramePath(raw: string): string {
  // Normalise Windows separators and file URLs so marker matching is uniform.
  let filePath = raw.replace(/^file:\/\//, "").replace(/\\/g, "/");
  const drive = /^\/?([A-Za-z]:)\//.exec(filePath);
  if (drive) filePath = `${drive[1]}/${filePath.slice(drive[0].length)}`;
  for (const marker of [
    ".open-next/",
    "node_modules/",
    ".next/",
    "scripts/",
    "src/",
    "app/",
    "components/",
  ]) {
    const at = filePath.indexOf(marker);
    if (at > 0) return filePath.slice(at);
  }
  return filePath;
}

/**
 * Parse a V8 stack into sanitized frames (innermost first). Only the `at ...`
 * lines become frames; the leading `Error: <message>` line is dropped (the
 * message is already scrubbed and sent separately). Never throws.
 */
export function parseStackFrames(stack: string | undefined | null): ErrorFrame[] {
  if (!stack) return [];
  const frames: ErrorFrame[] = [];
  try {
    for (const line of stack.split(/\r?\n/)) {
      const m = /^\s*at\s+(.+?)\s*$/.exec(line);
      if (!m) continue;
      const rest = m[1];
      // Accept `fn (loc)`, `async fn (loc)` and a bare `loc`.
      let fn: string | undefined;
      let loc = rest;
      const paren = /^(.*?)\s*\((.*)\)$/.exec(rest);
      if (paren) {
        fn = paren[1].trim();
        loc = paren[2].trim();
      }
      let filename = loc;
      let lineno: number | undefined;
      let colno: number | undefined;
      const pos = /^(.*):(\d+):(\d+)$/.exec(loc);
      if (pos) {
        filename = pos[1];
        lineno = Number(pos[2]);
        colno = Number(pos[3]);
      }
      filename = normalizeFramePath(filename);
      if (!filename) continue;
      frames.push({
        function: fn ? scrubFrameText(fn) : undefined,
        filename: scrubFrameText(filename),
        lineno,
        colno,
      });
      if (frames.length >= MAX_STACK_FRAMES) break;
    }
  } catch {
    /* parsing a stack must never break capture */
  }
  return frames;
}

/**
 * Reduce a thrown value to a safe, non-secret message. Only the error `name` and
 * a *classified* message are kept: a raw message can carry a token, an email or
 * a wallet address, so it is scrubbed and truncated, never assumed safe.
 */
function safeError(err: unknown): { name: string; message: string; stack: ErrorFrame[] } {
  if (err instanceof Error) {
    return {
      name: err.name || "Error",
      message: scrubMessage(String(err.message ?? "")),
      stack: parseStackFrames(typeof err.stack === "string" ? err.stack : undefined),
    };
  }
  const raw = typeof err === "string" ? err : "unknown";
  return { name: "NonError", message: scrubMessage(raw), stack: [] };
}

/** Optional delivery hint: lets the Worker keep a fire-and-forget send alive. */
export interface CaptureOptions {
  waitUntil?: (promise: Promise<unknown>) => void;
}

/**
 * Capture an error for observability. Always emits a local structured log line
 * (sanitized) and forwards a sanitized event to the sink if one is installed.
 * Never throws.
 */
export function captureError(
  err: unknown,
  context: ErrorContext = {},
  options: CaptureOptions = {},
): void {
  const { name, message, stack } = safeError(err);
  const safeContext = sanitize(context);
  const firstFrame = stack[0];
  try {
    logEvent("error", "app.error", {
      error_name: name,
      error_message: message,
      error_at: firstFrame
        ? `${firstFrame.filename}${firstFrame.lineno != null ? `:${firstFrame.lineno}` : ""}`
        : undefined,
      stack_depth: stack.length || undefined,
      ...safeContext,
    });
  } catch {
    /* logging must never break a request */
  }
  try {
    const result = sink.capture({
      message,
      name,
      requestId: typeof context.request_id === "string" ? context.request_id : undefined,
      context: safeContext,
      stack,
    });
    // A sink may return a promise (e.g. an HTTP POST). Attach a catch so a
    // rejection can never surface as an unhandled rejection, and hand it to
    // `waitUntil` when the runtime provides one.
    if (result && typeof (result as Promise<void>).then === "function") {
      const guarded = Promise.resolve(result).catch(() => {
        /* a broken sink must never break a request */
      });
      if (options.waitUntil) {
        try {
          options.waitUntil(guarded);
        } catch {
          void guarded;
        }
      }
    }
  } catch {
    /* a broken sink must never break a request */
  }
}

// ---------------------------------------------------------------------------
// Sentry-compatible sink (also works with GlitchTip, which speaks the same DSN
// and Store API). Inactive unless `installErrorTracking()` finds a DSN.
// ---------------------------------------------------------------------------

export interface SentryDsn {
  scheme: string;
  host: string;
  projectId: string;
  publicKey: string;
}

/**
 * Parse a Sentry-style DSN: `https://<publicKey>@<host>/<projectId>`.
 * Returns `null` for anything malformed. Never throws.
 */
export function parseSentryDsn(raw: string | undefined | null): SentryDsn | null {
  if (!raw || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const publicKey = decodeURIComponent(url.username);
    const projectId = url.pathname.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!publicKey || !url.host || !projectId) return null;
    return {
      scheme: url.protocol.replace(":", ""),
      host: url.host,
      projectId,
      publicKey,
    };
  } catch {
    return null;
  }
}

export interface SentrySinkOptions {
  dsn: SentryDsn;
  environment?: string;
  release?: string;
  timeoutMs?: number;
}

function newEventId(): string {
  try {
    const id = crypto.randomUUID();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return id.replace(/-/g, "");
    return id.replace(/[^0-9a-f]/gi, "").slice(0, 32) || Date.now().toString(16);
  } catch {
    return `${Date.now().toString(16)}${Math.floor(Math.random() * 1e9).toString(16)}`.slice(0, 32);
  }
}

/**
 * Post sanitized events to a Sentry-compatible Store endpoint.
 *
 * The event carries only: the (already scrubbed) message/name, the request id,
 * the sanitized context, and the configured environment/release. No headers,
 * cookies, bodies or IP addresses are ever attached.
 */
export class SentryHttpSink implements ErrorSink {
  private readonly endpoint: string;
  private readonly auth: string;
  private readonly environment?: string;
  private readonly release?: string;
  private readonly timeoutMs: number;

  constructor(options: SentrySinkOptions) {
    const { dsn } = options;
    this.endpoint = `${dsn.scheme}://${dsn.host}/api/${dsn.projectId}/store/`;
    this.auth = `Sentry sentry_version=7, sentry_client=ignispayments/1.0, sentry_key=${dsn.publicKey}`;
    this.environment = options.environment;
    this.release = options.release;
    this.timeoutMs = options.timeoutMs ?? 3000;
  }

  capture(event: {
    message: string;
    name: string;
    requestId?: string;
    context: Record<string, unknown>;
    stack?: ErrorFrame[];
  }): Promise<void> {
    // Sentry wants frames oldest -> newest (most recent call last); a JS stack is
    // innermost-first, so reverse it. Only the sanitized function/file/line
    // triple is ever included — no locals, no arguments, no message text.
    const frames =
      event.stack && event.stack.length
        ? [...event.stack].reverse().map((frame) => ({
            filename: frame.filename,
            function: frame.function,
            lineno: frame.lineno,
            colno: frame.colno,
            in_app: !/node_modules\//.test(frame.filename),
          }))
        : undefined;
    const payload = {
      event_id: newEventId(),
      timestamp: Date.now() / 1000,
      platform: "javascript",
      level: "error",
      logger: "ignispayments",
      environment: this.environment,
      release: this.release,
      message: { formatted: event.message },
      exception: {
        values: [
          { type: event.name, value: event.message, stacktrace: frames ? { frames } : undefined },
        ],
      },
      tags: event.requestId ? { request_id: event.requestId } : {},
      extra: event.context,
    };

    let signal: AbortSignal | undefined;
    try {
      const abort = AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal };
      if (abort && typeof abort.timeout === "function") signal = abort.timeout(this.timeoutMs);
    } catch {
      /* older runtimes: no timeout */
    }

    return fetch(this.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-sentry-auth": this.auth,
      },
      body: JSON.stringify(payload),
      signal,
    })
      .then(() => {
        /* 2xx (or anything else) — delivery is best-effort */
      })
      .catch(() => {
        /* network/abort failures must never propagate */
      });
  }
}

export interface ErrorTrackingStatus {
  enabled: boolean;
  reason:
    | "installed"
    | "already-installed"
    | "no-dsn"
    | "invalid-dsn"
    | "disabled-by-flag"
    | "install-error";
}

type ErrorTrackingEnv = Record<string, string | undefined>;

let settled = false;

/**
 * Install the Sentry-compatible sink from the environment, once. Safe to call at
 * startup (Node) and per-request (Worker). Returns what happened without ever
 * throwing.
 *
 * - no DSN ................ stays a no-op (not settled; retried so a Worker whose
 *                           `process.env` is populated later can still install)
 * - invalid DSN ........... stays a no-op, settled (config won't become valid)
 * - `ERROR_TRACKING_ENABLED=false|0|off` ... stays a no-op (kill switch), settled
 */
export function installErrorTracking(
  env: ErrorTrackingEnv = process.env as ErrorTrackingEnv,
): ErrorTrackingStatus {
  try {
    if (settled) {
      return { enabled: hasErrorSink(), reason: "already-installed" };
    }

    const flag = (env.ERROR_TRACKING_ENABLED ?? "").trim().toLowerCase();
    if (flag === "false" || flag === "0" || flag === "off") {
      settled = true;
      return { enabled: false, reason: "disabled-by-flag" };
    }

    const rawDsn = env.ERROR_TRACKING_DSN;
    const dsn = parseSentryDsn(rawDsn);
    if (!dsn) {
      if (rawDsn && rawDsn.trim()) {
        settled = true;
        logEvent("warn", "error_tracking.invalid_dsn", {});
        return { enabled: false, reason: "invalid-dsn" };
      }
      return { enabled: false, reason: "no-dsn" };
    }

    const environment = (env.ERROR_TRACKING_ENVIRONMENT ?? env.NODE_ENV ?? "production").trim();
    const release = (env.ERROR_TRACKING_RELEASE ?? "").trim();
    setErrorSink(
      new SentryHttpSink({
        dsn,
        environment: environment || undefined,
        release: release || undefined,
      }),
    );
    settled = true;
    // Diagnostics only: the DSN itself (a secret) is never logged.
    logEvent("info", "error_tracking.enabled", {
      environment: environment || undefined,
      release: release || undefined,
    });
    return { enabled: true, reason: "installed" };
  } catch {
    settled = true;
    return { enabled: false, reason: "install-error" };
  }
}

/** True once `installErrorTracking` has made a final decision. */
export function isErrorTrackingSettled(): boolean {
  return settled;
}

/** Test-only: forget the settled decision and clear the sink. */
export function _resetErrorTrackingForTests(): void {
  settled = false;
  setErrorSink(null);
}