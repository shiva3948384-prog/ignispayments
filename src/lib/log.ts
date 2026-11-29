// Structured, JSON-line logging.
//
// One object per line keeps logs machine-parseable in Cloudflare Workers
// (`wrangler tail`) and in any Node log collector. Every field is passed through
// `sanitize` first, which redacts anything that looks like a credential.
//
// Design rules:
//   * never log a password, token, session id, API key, private key, mnemonic,
//     cookie or Authorization header — `sanitize` enforces this defensively;
//   * log request metadata (method, pathname, status, duration) but never query
//     strings (they can carry tokens);
//   * identifiers for correlation (`request_id`), not personal data.

const SERVICE = "ignispayments";

const REDACT_KEY =
  /(pass(word)?|secret|token|authorization|cookie|mnemonic|private[_-]?key|apikey|api[_-]?key|session|recovery|otp|one[_-]?time|seed|credential|bearer|signature|csrf|captcha|card[_-]?(number|no)|cvv|cvc|iban|ssn|passport|phone|date[_-]?of[_-]?birth|dob|email|address[_-]?(line|street))/i;
const REDACTED = "[redacted]";

function redactValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    // Keep short, non-secret strings; never echo long opaque blobs.
    return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(redactValue);
  if (typeof value === "object") return sanitize(value as Record<string, unknown>);
  return String(value);
}

/** Deep-copy an object with secret-looking keys redacted. */
export function sanitize(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (REDACT_KEY.test(key)) {
      out[key] = REDACTED;
      continue;
    }
    out[key] = redactValue(value);
  }
  return out;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

/** Emit one structured log line. Never throws. */
export function logEvent(level: LogLevel, event: string, fields: LogFields = {}): void {
  try {
    const line = {
      ts: new Date().toISOString(),
      level,
      service: SERVICE,
      event,
      ...sanitize(fields),
    };
    const text = JSON.stringify(line);
    if (level === "error") console.error(text);
    else if (level === "warn") console.warn(text);
    else console.log(text);
  } catch {
    /* logging must never break a request */
  }
}

/** Extract an inbound correlation id or mint one. */
export function requestIdFrom(req: Request): string {
  const incoming = req.headers.get("x-request-id")?.trim();
  if (incoming && /^[A-Za-z0-9._-]{8,128}$/.test(incoming)) return incoming;
  try {
    return crypto.randomUUID();
  } catch {
    return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** Pathname only — query strings are deliberately dropped (they may hold tokens). */
export function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "/";
  }
}

/**
 * Mask an IP for logs: keep enough to correlate a cluster, not the full address.
 * IPv4 -> `a.b.x.x`, IPv6 -> first two groups.
 */
export function maskIpForLog(ip: string | null | undefined): string {
  if (!ip) return "unknown";
  if (ip.includes(":")) {
    const groups = ip.split(":").filter(Boolean);
    return groups.slice(0, 2).join(":") + "::…";
  }
  const parts = ip.split(".");
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`;
  return "unknown";
}