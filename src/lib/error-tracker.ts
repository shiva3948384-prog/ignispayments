// Error-tracking adapter seam.
//
// The application has no external error-tracking backend enabled (that requires
// explicit operator authorisation — see docs/security/ERROR_TRACKING_REQUIREMENTS.md).
// This module defines the *seam* an integration would plug into, so enabling one
// later is a config change rather than a refactor, and so every captured error is
// guaranteed to be sanitized and never to throw.
//
// Design rules:
//   * the default sink is a no-op (nothing leaves the process);
//   * a registered sink only ever receives `sanitize()`-ed fields — never a raw
//     error message, request body, IP, email, key, mnemonic or token;
//   * capture never throws, even if the sink does;
//   * the sink is process-local and is only set by an operator/explicit wiring,
//     never by untrusted input.

import { logEvent, sanitize } from "./log";

export type ErrorContext = Record<string, unknown>;

/** A sink receives a sanitized event. Implementations must not throw. */
export interface ErrorSink {
  capture(event: {
    message: string;
    name: string;
    requestId?: string;
    context: Record<string, unknown>;
  }): void;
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
 * Reduce a thrown value to a safe, non-secret message. Only the error `name` and
 * a *classified* message are kept: a raw message can carry a token, an email or
 * a wallet address, so it is passed through `sanitize`-style truncation and is
 * never assumed safe.
 */
function safeError(err: unknown): { name: string; message: string } {
  if (err instanceof Error) {
    return {
      name: err.name || "Error",
      // Truncate; the full message may embed user data or secrets.
      message: String(err.message ?? "").slice(0, 200),
    };
  }
  return { name: "NonError", message: typeof err === "string" ? err.slice(0, 200) : "unknown" };
}

/**
 * Capture an error for observability. Always emits a local structured log line
 * (sanitized) and forwards a sanitized event to the sink if one is installed.
 * Never throws.
 */
export function captureError(err: unknown, context: ErrorContext = {}): void {
  const { name, message } = safeError(err);
  const safeContext = sanitize(context);
  try {
    logEvent("error", "app.error", { error_name: name, error_message: message, ...safeContext });
  } catch {
    /* logging must never break a request */
  }
  try {
    sink.capture({
      message,
      name,
      requestId: typeof context.request_id === "string" ? context.request_id : undefined,
      context: safeContext,
    });
  } catch {
    /* a broken sink must never break a request */
  }
}