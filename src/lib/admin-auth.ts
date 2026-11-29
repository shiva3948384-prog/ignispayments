import { cookies } from "next/headers";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { sign, safeEqual, equalBytes } from "./crypto";

// Operator (self-hosted gateway owner) console auth.
//
// The console is controlled by a single env password — there are no admin rows
// in the database. It is disabled entirely unless ADMIN_PASSWORD is set, in
// which case /admin (and /api/admin/*) return 404 so the surface stays hidden.

const COOKIE_NAME = "cp_admin";
const MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours

/** Operator sign-in email. Defaults to the dedicated admin address. */
const DEFAULT_ADMIN_EMAIL = "adminauth@ignispayments.in";

export function isAdminEnabled(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD?.trim());
}

export function getAdminEmail(): string {
  return (process.env.ADMIN_EMAIL?.trim() || DEFAULT_ADMIN_EMAIL).toLowerCase();
}

/**
 * Constant-time password check. Both sides are hashed first so the comparison
 * length never depends on the input or the configured password.
 */
export function verifyAdminPassword(input: string): boolean {
  const expected = process.env.ADMIN_PASSWORD?.trim() ?? "";
  if (!expected) return false;
  const a = sha256(utf8ToBytes(input));
  const b = sha256(utf8ToBytes(expected));
  return equalBytes(a, b);
}

/** Constant-time, case-insensitive email check. */
export function verifyAdminEmail(input: string): boolean {
  const a = sha256(utf8ToBytes(input.trim().toLowerCase()));
  const b = sha256(utf8ToBytes(getAdminEmail()));
  return equalBytes(a, b);
}

/**
 * Email + password check. Both are always evaluated (no early return) so the
 * response time does not reveal which half was wrong.
 */
export function verifyAdminCredentials(email: string, password: string): boolean {
  const emailOk = verifyAdminEmail(email);
  const passwordOk = verifyAdminPassword(password);
  return emailOk && passwordOk;
}

type AdminPayload = { role: "admin"; iat: number };

function encode(payload: AdminPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function decode(token: string | undefined): AdminPayload | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  if (!safeEqual(sig, sign(body))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString());
    if (parsed.role !== "admin" || typeof parsed.iat !== "number") return null;
    if (Date.now() - parsed.iat > MAX_AGE_SECONDS * 1000) return null;
    return parsed as AdminPayload;
  } catch {
    return null;
  }
}

export async function createAdminSession(): Promise<void> {
  const store = await cookies();
  store.set(COOKIE_NAME, encode({ role: "admin", iat: Date.now() }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function destroyAdminSession(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

/** True only when the console is enabled AND the caller has a valid session. */
export async function isAdmin(): Promise<boolean> {
  if (!isAdminEnabled()) return false;
  const store = await cookies();
  return decode(store.get(COOKIE_NAME)?.value) !== null;
}
