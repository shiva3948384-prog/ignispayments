// Time-based one-time passwords (TOTP, RFC 6238) for optional 2FA.
//
// Built only on established primitives already in the dependency tree:
//   * HMAC-SHA1        -> @noble/hashes (hmac + sha1)
//   * base32 encoding  -> @scure/base
//
// TOTP uses HMAC-SHA1 by convention so codes work in Google Authenticator,
// Authy, 1Password, etc. We implement only the tiny RFC 6238 assembly around
// those vetted primitives (no custom cryptography), and verify it against the
// RFC 6238 test vectors in `scripts/totp-test.ts`.

import { hmac } from "@noble/hashes/hmac.js";
import { sha1 } from "@noble/hashes/legacy.js";
import { base32nopad } from "@scure/base";
import { sha256Hex } from "./crypto";

export const TOTP_DIGITS = 6;
export const TOTP_STEP_SECONDS = 30;
/** Accept the previous/next step to tolerate small clock drift (±30 s). */
export const TOTP_WINDOW = 1;

/** Generate a fresh 160-bit secret encoded as unpadded uppercase base32. */
export function generateTotpSecret(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return base32nopad.encode(bytes);
}

/** Decode a base32 secret; returns null if it is not valid base32. */
export function decodeTotpSecret(secret: string): Uint8Array | null {
  try {
    return base32nopad.decode(secret.replace(/\s+/g, "").toUpperCase());
  } catch {
    return null;
  }
}

function counterBytes(counter: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(c & 0xffn);
    c >>= 8n;
  }
  return out;
}

/** Constant-time compare of two ASCII digit strings. */
function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * HOTP value for a counter (RFC 4226). Pure and deterministic so the RFC 6238
 * vectors can be asserted directly.
 */
export function hotp(
  secret: Uint8Array,
  counter: bigint,
  digits = TOTP_DIGITS,
): string {
  const mac = hmac(sha1, secret, counterBytes(counter));
  const offset = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[offset] & 0x7f) << 24) |
    ((mac[offset + 1] & 0xff) << 16) |
    ((mac[offset + 2] & 0xff) << 8) |
    (mac[offset + 3] & 0xff);
  const code = bin % 10 ** digits;
  return String(code).padStart(digits, "0");
}

/** TOTP value for a wall-clock time (ms). */
export function totp(
  secret: Uint8Array,
  timeMs: number,
  stepSeconds = TOTP_STEP_SECONDS,
  digits = TOTP_DIGITS,
): string {
  const counter = BigInt(Math.floor(timeMs / 1000 / stepSeconds));
  return hotp(secret, counter, digits);
}

/**
 * Verify a submitted code against the current time, accepting `window` steps on
 * either side. `now` is injectable for deterministic tests.
 */
export function verifyTotp(
  secret: Uint8Array,
  code: string,
  options: { now?: number; window?: number; digits?: number; stepSeconds?: number } = {},
): boolean {
  const digits = options.digits ?? TOTP_DIGITS;
  const stepSeconds = options.stepSeconds ?? TOTP_STEP_SECONDS;
  const window = options.window ?? TOTP_WINDOW;
  const now = options.now ?? Date.now();

  const submitted = code.replace(/\s+/g, "");
  if (!new RegExp(`^\\d{${digits}}$`).test(submitted)) return false;

  const counter = BigInt(Math.floor(now / 1000 / stepSeconds));
  for (let w = -window; w <= window; w++) {
    const c = counter + BigInt(w);
    if (c < 0n) continue;
    if (timingSafeEqualStr(hotp(secret, c, digits), submitted)) return true;
  }
  return false;
}

/** Build the otpauth:// URI an authenticator app scans (QR). */
export function otpauthUrl(input: {
  secretBase32: string;
  account: string;
  issuer?: string;
}): string {
  const issuer = input.issuer ?? "IgnisPayments";
  const label = encodeURIComponent(`${issuer}:${input.account}`);
  const params = new URLSearchParams({
    secret: input.secretBase32.replace(/=+$/, "").toUpperCase(),
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// one-time recovery codes
// ---------------------------------------------------------------------------

/**
 * Generate `count` recovery codes (plaintext, shown once) plus their SHA-256
 * hashes (persisted). Codes are grouped for readability: `XXXX-XXXX`.
 */
export function generateRecoveryCodes(count = 8): { codes: string[]; hashes: string[] } {
  const codes: string[] = [];
  const hashes: string[] = [];
  const seen = new Set<string>();
  while (codes.length < count) {
    const bytes = new Uint8Array(5);
    crypto.getRandomValues(bytes);
    const raw = base32nopad.encode(bytes).slice(0, 8).toUpperCase();
    const code = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    if (seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
    hashes.push(sha256Hex(code));
  }
  return { codes, hashes };
}

/** Hash a submitted recovery code for comparison with stored hashes. */
export function hashRecoveryCode(code: string): string {
  return sha256Hex(code.trim().toUpperCase());
}

/** Constant-time-ish membership check of a recovery-code hash. */
export function isRecoveryHash(hash: string, hashes: string[]): boolean {
  let found = false;
  for (const h of hashes) {
    // Compare all entries (no early exit) to avoid a timing oracle on index.
    if (timingSafeEqualStr(h, hash)) found = true;
  }
  return found;
}