// Two-factor authentication: signed short-lived login challenge + verification
// of a TOTP code or a one-time recovery code.
//
// The challenge is a signed, 5-minute token issued AFTER a correct password so
// that the password proof is not repeated. It contains only the merchant id and
// a purpose marker — no secret.

import { sign, safeEqual } from "./crypto";
import { prisma } from "./db";
import {
  decodeTotpSecret,
  verifyTotp,
  hashRecoveryCode,
  isRecoveryHash,
} from "./totp";

const CHALLENGE_TTL_MS = 5 * 60_000;

type ChallengePayload = { m: string; p: "2fa"; iat: number };

export function createTwoFactorChallenge(merchantId: string): string {
  const payload: ChallengePayload = { m: merchantId, p: "2fa", iat: Date.now() };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** Validate a 2FA challenge token; returns the merchant id or null. */
export function readTwoFactorChallenge(token: string | undefined): string | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  if (!safeEqual(sig, sign(body))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString()) as ChallengePayload;
    if (parsed.p !== "2fa" || typeof parsed.m !== "string") return null;
    if (typeof parsed.iat !== "number") return null;
    if (Date.now() - parsed.iat > CHALLENGE_TTL_MS) return null;
    return parsed.m;
  } catch {
    return null;
  }
}

function parseHashes(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export type SecondFactorResult = {
  ok: boolean;
  usedRecovery: boolean;
  remainingRecovery: number | null;
};

/**
 * Verify a TOTP code (6 digits) or a recovery code (XXXX-XXXX) for a merchant.
 * A successful recovery code is consumed (removed from the stored hashes).
 */
export async function verifySecondFactor(
  merchantId: string,
  code: string,
): Promise<SecondFactorResult> {
  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
    select: { twoFactorSecret: true, twoFactorEnabled: true, twoFactorRecovery: true },
  });
  if (!merchant || !merchant.twoFactorEnabled || !merchant.twoFactorSecret) {
    return { ok: false, usedRecovery: false, remainingRecovery: null };
  }

  const secret = decodeTotpSecret(merchant.twoFactorSecret);
  if (secret && verifyTotp(secret, code)) {
    return { ok: true, usedRecovery: false, remainingRecovery: null };
  }

  const hashes = parseHashes(merchant.twoFactorRecovery);
  const submitted = hashRecoveryCode(code);
  if (isRecoveryHash(submitted, hashes)) {
    const remaining = hashes.filter((h) => h !== submitted);
    await prisma.merchant.update({
      where: { id: merchantId },
      data: { twoFactorRecovery: JSON.stringify(remaining) },
    });
    return { ok: true, usedRecovery: true, remainingRecovery: remaining.length };
  }

  return { ok: false, usedRecovery: false, remainingRecovery: null };
}