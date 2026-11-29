// Cryptography shared by web, API and the watcher.
//
// Everything here must run on Cloudflare Workers, so we avoid `node:crypto`:
//   * signing  -> @noble/hashes HMAC-SHA256 (synchronous, no native deps)
//   * compare  -> constant-time byte comparison
//   * passwords-> bcrypt in Postgres (Supabase RPC) on the edge, because the
//                 Workers Free plan caps CPU at 10 ms per request and a local
//                 KDF would blow that budget. On Node/offline we fall back to
//                 WebCrypto PBKDF2, which has no such limit.

import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import { restConfigured, rpcCall } from "./rest";

const encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// constant-time helpers
// ---------------------------------------------------------------------------

/** Constant-time comparison of two byte arrays (lengths are treated as public). */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Constant-time comparison of two strings (compared as UTF-8 bytes). */
export function safeEqual(a: string, b: string): boolean {
  return equalBytes(utf8ToBytes(a), utf8ToBytes(b));
}

/**
 * Deterministic SHA-256 of a string as lowercase hex.
 *
 * Used to look API keys up by a stored hash: the key is high-entropy random so
 * a fast hash is safe, and being deterministic it can back a unique index
 * (unlike the salted password hash above).
 */
export function sha256Hex(input: string): string {
  return bytesToHex(sha256(utf8ToBytes(input)));
}

// ---------------------------------------------------------------------------
// password hashing
// ---------------------------------------------------------------------------

const PBKDF2_ITERATIONS = 100_000;

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number, bits: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    key,
    bits,
  );
  return new Uint8Array(derived);
}

/**
 * Hash a password.
 *
 * Format is either `$2a$…` (bcrypt, produced by Postgres) when Supabase is
 * configured, or `pbkdf2$<iterations>$<salt-hex>$<hash-hex>` when it is not
 * (offline development / CI).
 */
export async function hashPassword(password: string): Promise<string> {
  if (restConfigured()) {
    const res = await rpcCall<string>("cp_hash_password", { pw: password });
    if (typeof res.data === "string" && res.data) return res.data;
    throw new Error("Password hashing service returned no value.");
  }
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS, 256);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}

/** Verify a password against a stored hash (bcrypt or the PBKDF2 fallback). */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored) return false;

  // bcrypt (from Postgres pgcrypto).
  if (stored.startsWith("$2")) {
    if (!restConfigured()) return false;
    const res = await rpcCall<boolean>("cp_verify_password", { pw: password, hash: stored });
    return res.data === true;
  }

  // PBKDF2 fallback.
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations <= 0) return false;
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (expected.length === 0) return false;
  const actual = await pbkdf2(password, salt, iterations, expected.length * 8);
  return equalBytes(actual, expected);
}

// ---------------------------------------------------------------------------
// signing
// ---------------------------------------------------------------------------

// In production a missing secret would let anyone forge session cookies, so we
// fail fast instead of silently falling back to a well-known value.
const APP_SECRET =
  process.env.APP_SECRET ??
  (process.env.NODE_ENV === "production" ? "" : "insecure-dev-secret");

if (!APP_SECRET) {
  throw new Error(
    "APP_SECRET is not set. Set it to a long random string in production.",
  );
}

/** Sign an arbitrary payload string with the app secret (HMAC-SHA256, hex). */
export function sign(payload: string): string {
  return bytesToHex(hmac(sha256, utf8ToBytes(APP_SECRET), utf8ToBytes(payload)));
}