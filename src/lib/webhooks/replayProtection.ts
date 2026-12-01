// =============================================================================
// PROPOSED — webhook replay protection (Round 3). NOT wired into the live app.
// =============================================================================
//
// Round 2 found that the signed-webhook implementation had no freshness check:
// a captured delivery could be replayed forever. This module adds, without
// changing the existing `x-ignis-signature` / `x-nowpayments-sig` contract:
//
//   * a signed timestamp (recommended scope `timestamp.body`),
//   * a bounded freshness window (default ±300 s),
//   * constant-time signature comparison,
//   * a replay store keyed on (merchant, event id) so the first delivery wins,
//   * explicit merchant-ownership checks,
//   * redaction for delivery logs.
//
// Crypto is Web Crypto only, so the same module runs in Node and the Worker.
//
// COMPATIBILITY NOTE: the existing dispatcher signs with HMAC-SHA512. Some
// provider docs/examples reference HMAC-SHA256. Both are supported explicitly
// via `algorithm`; the default stays SHA-512 to match the shipped contract.
// Do not silently switch an existing merchant to SHA-256 — that would break
// every verifier they have.

export type HmacAlgorithm = "SHA-256" | "SHA-512";
export type SignatureScope = "body" | "timestamp.body";

/** ±5 minutes. Wide enough for retries, short enough to kill replays. */
export const DEFAULT_TOLERANCE_SECONDS = 300;

export const TIMESTAMP_HEADER = "x-ignis-timestamp";
export const EVENT_ID_HEADER = "x-ignis-event-id";

export type WebhookStatus =
  | "accepted"
  | "duplicate"
  | "stale"
  | "future"
  | "invalid_signature"
  | "forbidden"
  | "invalid_payload";

export type FreshnessReason =
  | "MISSING_TIMESTAMP"
  | "INVALID_TIMESTAMP"
  | "STALE_TIMESTAMP"
  | "FUTURE_TIMESTAMP";

export interface FreshnessResult {
  ok: boolean;
  reason?: FreshnessReason;
  timestampSeconds?: number;
}

export class WebhookReplayError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "WebhookReplayError";
  }
}

/* ================================ crypto ================================= */

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new WebhookReplayError(
      "WEB_CRYPTO_UNAVAILABLE",
      "Web Crypto (globalThis.crypto.subtle) is unavailable in this runtime",
    );
  }
  return c.subtle;
}

function bytesToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Lowercase hex, tolerating common `sha256=` prefixes and whitespace. */
export function normaliseHex(value: string): string {
  return value.trim().toLowerCase().replace(/^sha(256|512)=/, "");
}

/**
 * Constant-time-ish comparison of two hex digests.
 *
 * JavaScript cannot guarantee true constant time, but this avoids the obvious
 * early-exit/`===` leak: it always walks the full (equal-length) string.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const left = normaliseHex(a);
  const right = normaliseHex(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

export async function hmacHex(
  secret: string,
  message: string,
  algorithm: HmacAlgorithm = "SHA-512",
): Promise<string> {
  if (!secret) throw new WebhookReplayError("MISSING_SECRET", "webhook secret is required");
  const key = await subtle().importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"],
  );
  const sig = await subtle().sign("HMAC", key, new TextEncoder().encode(message));
  return bytesToHex(sig);
}

export async function sha256Hex(message: string): Promise<string> {
  const digest = await subtle().digest("SHA-256", new TextEncoder().encode(message));
  return bytesToHex(digest);
}

/* ============================== freshness ================================ */

export function checkTimestampFreshness(
  timestamp: number | string | undefined | null,
  nowSeconds: number,
  toleranceSeconds: number = DEFAULT_TOLERANCE_SECONDS,
): FreshnessResult {
  if (timestamp === undefined || timestamp === null || String(timestamp).trim() === "") {
    return { ok: false, reason: "MISSING_TIMESTAMP" };
  }
  const value = typeof timestamp === "number" ? timestamp : Number(String(timestamp).trim());
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    return { ok: false, reason: "INVALID_TIMESTAMP" };
  }
  if (!Number.isFinite(nowSeconds) || toleranceSeconds < 0) {
    throw new WebhookReplayError("INVALID_CLOCK", "nowSeconds must be finite and tolerance >= 0");
  }
  if (value < nowSeconds - toleranceSeconds) {
    return { ok: false, reason: "STALE_TIMESTAMP", timestampSeconds: value };
  }
  if (value > nowSeconds + toleranceSeconds) {
    return { ok: false, reason: "FUTURE_TIMESTAMP", timestampSeconds: value };
  }
  return { ok: true, timestampSeconds: value };
}

/* ============================== verification ============================= */

export interface VerifyWebhookInput {
  secret: string;
  rawBody: string;
  /** Header value; may include a `sha256=` prefix. */
  signature: string | undefined | null;
  /** Unix seconds from the signed timestamp header. */
  timestamp: number | string | undefined | null;
  nowSeconds?: number;
  toleranceSeconds?: number;
  /** Defaults to SHA-512 to preserve the existing contract. */
  algorithm?: HmacAlgorithm;
  /**
   * `timestamp.body` (default for new integrations) binds the timestamp to the
   * signature. `body` reproduces the legacy raw-body contract.
   */
  scope?: SignatureScope;
}

export interface VerifyWebhookResult {
  ok: boolean;
  reason?:
    | "MISSING_SIGNATURE"
    | "MISSING_SECRET"
    | FreshnessReason
    | "SIGNATURE_MISMATCH";
  payloadHash: string;
}

/**
 * Verify freshness first (cheap replay rejection), then the HMAC. A stale
 * delivery is rejected even if its signature is valid, because a valid old
 * signature is exactly what a replay attacker has.
 */
export async function verifyWebhookSignature(
  input: VerifyWebhookInput,
): Promise<VerifyWebhookResult> {
  const payloadHash = await sha256Hex(input.rawBody);
  if (!input.signature) {
    return { ok: false, reason: "MISSING_SIGNATURE", payloadHash };
  }
  if (!input.secret) {
    return { ok: false, reason: "MISSING_SECRET", payloadHash };
  }
  const freshness = checkTimestampFreshness(
    input.timestamp,
    input.nowSeconds ?? Math.floor(Date.now() / 1000),
    input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS,
  );
  if (!freshness.ok) {
    return { ok: false, reason: freshness.reason, payloadHash };
  }
  const scope = input.scope ?? "timestamp.body";
  const message =
    scope === "timestamp.body" ? `${freshness.timestampSeconds}.${input.rawBody}` : input.rawBody;
  const expected = await hmacHex(input.secret, message, input.algorithm ?? "SHA-512");
  if (!timingSafeEqualHex(expected, input.signature)) {
    return { ok: false, reason: "SIGNATURE_MISMATCH", payloadHash };
  }
  return { ok: true, payloadHash };
}

/* =============================== replay ================================= */

/**
 * Persistence port. `claim` must be atomic: it returns true for the first
 * delivery of (merchantId, eventId) and false for every replay. The
 * PostgreSQL reference uses a UNIQUE (merchant_id, event_id) constraint plus
 * `INSERT ... ON CONFLICT DO NOTHING`.
 */
export interface ReplayStore {
  claim(merchantId: string, eventId: string): Promise<boolean>;
}

export interface IncomingWebhook {
  /** Merchant the receiver believes it is serving. */
  expectedMerchantId: string;
  /** Merchant claimed by the payload. */
  merchantId: string;
  eventId: string;
  eventType: string;
  timestamp: number | string | undefined | null;
  rawBody: string;
  signature: string | undefined | null;
  /** Used only when `deps.secretFor` is not supplied (single-merchant tests). */
  secret?: string;
}

export interface IngestDeps {
  store: ReplayStore;
  nowSeconds: () => number;
  toleranceSeconds?: number;
  algorithm?: HmacAlgorithm;
  scope?: SignatureScope;
  /**
   * Per-merchant secret lookup. When omitted, `secret` must be supplied on the
   * input; a receiver should never use one global secret for every merchant.
   */
  secretFor?: (merchantId: string) => Promise<string | null> | string | null;
}

export interface IngestResult {
  status: WebhookStatus;
  payloadHash: string;
  reason?: string;
}

function parseJson(rawBody: string): unknown {
  try {
    return JSON.parse(rawBody);
  } catch {
    return undefined;
  }
}

/**
 * Full inbound pipeline: valid JSON -> signature/freshness -> merchant
 * ownership -> atomic replay claim. Ownership is checked before the claim so a
 * validly-signed event for another merchant can never consume an event id in
 * this merchant's namespace.
 */
export async function ingestWebhook(
  input: IncomingWebhook,
  deps: IngestDeps,
): Promise<IngestResult> {
  const payloadHash = await sha256Hex(input.rawBody);
  if (parseJson(input.rawBody) === undefined) {
    return { status: "invalid_payload", payloadHash, reason: "INVALID_JSON" };
  }
  if (!input.eventId || !input.eventType) {
    return { status: "invalid_payload", payloadHash, reason: "MISSING_EVENT_METADATA" };
  }

  const secret = deps.secretFor
    ? await deps.secretFor(input.merchantId)
    : (input.secret ?? null);
  if (!secret) {
    return { status: "forbidden", payloadHash, reason: "UNKNOWN_MERCHANT" };
  }

  const verified = await verifyWebhookSignature({
    secret,
    rawBody: input.rawBody,
    signature: input.signature,
    timestamp: input.timestamp,
    nowSeconds: deps.nowSeconds(),
    toleranceSeconds: deps.toleranceSeconds,
    algorithm: deps.algorithm,
    scope: deps.scope,
  });
  if (!verified.ok) {
    const status: WebhookStatus =
      verified.reason === "STALE_TIMESTAMP"
        ? "stale"
        : verified.reason === "FUTURE_TIMESTAMP"
          ? "future"
          : verified.reason === "INVALID_TIMESTAMP" || verified.reason === "MISSING_TIMESTAMP"
            ? "stale"
            : "invalid_signature";
    return { status, payloadHash, reason: verified.reason };
  }

  if (input.merchantId !== input.expectedMerchantId) {
    return { status: "forbidden", payloadHash, reason: "MERCHANT_MISMATCH" };
  }

  const first = await deps.store.claim(input.merchantId, input.eventId);
  if (!first) return { status: "duplicate", payloadHash, reason: "EVENT_ALREADY_SEEN" };
  return { status: "accepted", payloadHash };
}

/* ============================== redaction =============================== */

const SENSITIVE_KEYS = [
  "secret",
  "token",
  "password",
  "signature",
  "authorization",
  "apikey",
  "api_key",
  "privatekey",
  "private_key",
  "mnemonic",
  "seed",
  "card",
  "cvv",
  "pan",
  "ip",
  "ipaddress",
  "ip_address",
  "ipHash",
];

function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase().replace(/[_-]/g, "");
  return SENSITIVE_KEYS.some((s) => k === s.replace(/[_-]/g, "") || k.includes(s.replace(/[_-]/g, "")));
}

/**
 * Recursively redact secrets and personal data before logging a webhook.
 * Never log the raw payload: it can contain an address, an email or a secret.
 */
export function redactForLog(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > 512 ? `${value.slice(0, 512)}...[TRUNCATED]` : value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((v) => redactForLog(v, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSensitiveKey(k) ? "[REDACTED]" : redactForLog(v, depth + 1);
    }
    return out;
  }
  return "[REDACTED]";
}