import { cookies } from "next/headers";
import { prisma } from "./db";
import { sign, safeEqual, sha256Hex } from "./crypto";
import { SESSION_HINT_COOKIE } from "./session-cookie";

const COOKIE_NAME = "cp_session";
// Non-httpOnly companion cookie used ONLY to pick the right nav buttons on
// fully-static marketing pages. It reveals nothing (just "signed in: yes/no")
// and grants no access — the real, signed session cookie above stays httpOnly.
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

type SessionToken = { m: string; s: string; iat: number };

/** Compile-time-safe payload used by the client-side hint (no secrets). */
export type MerchantSession = {
  merchant: {
    id: string;
    email: string;
    name: string | null;
    emailVerified: boolean;
    createdAt: Date;
    toleranceUsd: string;
    payoutAddress: string | null;
    autoWithdraw: boolean;
    twoFactorEnabled: boolean;
  };
  sessionId: string;
};

function encode(payload: SessionToken): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

/**
 * Verify a session cookie's signature and age. Pure (no database, no cookies),
 * so it is safe to unit-test and safe to call from static pages as a nav hint.
 *
 * NOTE: a token that passes here is *not* proof the session is still active —
 * `getCurrentMerchant` additionally checks the server-side Session row so a
 * revoked session cannot be used even though its signature is still valid.
 */
export function decodeSessionToken(token: string | undefined): SessionToken | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  if (!safeEqual(sig, sign(body))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString());
    if (typeof parsed.m !== "string" || typeof parsed.s !== "string") return null;
    if (typeof parsed.iat !== "number") return null;
    if (Date.now() - parsed.iat > SESSION_MAX_AGE_SECONDS * 1000) return null;
    return parsed as SessionToken;
  } catch {
    return null;
  }
}

/** Strip anything that could be huge or contain control chars from a UA string. */
function cleanUserAgent(ua: string | null | undefined): string | null {
  if (!ua) return null;
  return ua.replace(/[\r\n\t]/g, " ").slice(0, 300);
}

function hashIp(ip: string | null | undefined): string | null {
  return ip ? sha256Hex(ip) : null;
}

/**
 * Create a signed session cookie AND its server-side record. The cookie carries
 * the session id so it can be revoked (single session or all sessions) before
 * its natural expiry.
 */
export async function createSession(
  merchantId: string,
  meta?: { userAgent?: string | null; ip?: string | null },
): Promise<void> {
  const now = Date.now();
  const row = await prisma.session.create({
    data: {
      merchantId,
      expiresAt: new Date(now + SESSION_MAX_AGE_SECONDS * 1000),
      userAgent: cleanUserAgent(meta?.userAgent),
      ipHash: hashIp(meta?.ip),
    },
    select: { id: true },
  });

  const token = encode({ m: merchantId, s: row.id, iat: now });
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  store.set(SESSION_HINT_COOKIE, "1", {
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/** Revoke the current session server-side and clear the cookies. */
export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = decodeSessionToken(store.get(COOKIE_NAME)?.value);
  if (token) {
    await prisma.session
      .updateMany({
        where: { id: token.s, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      .catch(() => {});
  }
  store.delete(COOKIE_NAME);
  store.delete(SESSION_HINT_COOKIE);
}

/**
 * True when the request carries a valid (signed, unexpired) session cookie.
 *
 * DB-free on purpose: used only to choose nav buttons on static marketing
 * pages. It grants no access. Protected routes use `getCurrentMerchant`, which
 * also validates the server-side session row.
 */
export async function hasValidSession(): Promise<boolean> {
  const store = await cookies();
  return decodeSessionToken(store.get(COOKIE_NAME)?.value) !== null;
}

const MERCHANT_SELECT = {
  id: true,
  email: true,
  name: true,
  emailVerified: true,
  createdAt: true,
  toleranceUsd: true,
  payoutAddress: true,
  autoWithdraw: true,
  twoFactorEnabled: true,
} as const;

/**
 * Load and validate the current session + merchant.
 *
 * Enforces, in order: valid signature/age → session row exists → belongs to the
 * token's merchant → not revoked → not expired. Returns null on any failure.
 */
export async function getCurrentSession(): Promise<MerchantSession | null> {
  const store = await cookies();
  const token = decodeSessionToken(store.get(COOKIE_NAME)?.value);
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { id: token.s },
    include: { merchant: { select: MERCHANT_SELECT } },
  });
  if (!session) return null;
  if (session.merchantId !== token.m) return null;
  if (session.revokedAt) return null;
  if (session.expiresAt.getTime() <= Date.now()) return null;

  // Best-effort last-seen tracking, throttled to once a minute so normal use
  // does not add a write to every request.
  if (Date.now() - session.lastSeenAt.getTime() > 60_000) {
    prisma.session
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
      .catch(() => {});
  }

  return { merchant: session.merchant, sessionId: session.id };
}

/** Return the currently logged-in merchant, or null. */
export async function getCurrentMerchant() {
  const current = await getCurrentSession();
  return current?.merchant ?? null;
}

/** Active (non-revoked, unexpired) sessions for the account, newest first. */
export async function listSessions(merchantId: string) {
  return prisma.session.findMany({
    where: { merchantId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      createdAt: true,
      lastSeenAt: true,
      expiresAt: true,
      userAgent: true,
      ipHash: true,
    },
  });
}

/** Revoke one session belonging to the merchant. Returns rows affected (0/1). */
export async function revokeSession(merchantId: string, sessionId: string): Promise<number> {
  const res = await prisma.session.updateMany({
    where: { id: sessionId, merchantId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return res.count;
}

/**
 * Revoke every active session for the merchant (logout from all devices,
 * password change, 2FA change). Optionally keep the caller's own session.
 */
export async function revokeAllSessions(
  merchantId: string,
  exceptSessionId?: string,
): Promise<number> {
  const res = await prisma.session.updateMany({
    where: {
      merchantId,
      revokedAt: null,
      ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
    },
    data: { revokedAt: new Date() },
  });
  return res.count;
}