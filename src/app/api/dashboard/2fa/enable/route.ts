import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentSession } from "@/lib/session";
import { decodeTotpSecret, verifyTotp, generateRecoveryCodes } from "@/lib/totp";
import { recordSecurityEvent } from "@/lib/security-events";
import { clientIp } from "@/lib/ratelimit";

const Body = z.object({ code: z.string().min(1).max(32) });

// POST /api/dashboard/2fa/enable
//
// Confirms the pending secret with a live code, flips 2FA on, and returns a
// fresh set of one-time recovery codes (shown exactly once). Only the hashes are
// stored.
export async function POST(req: NextRequest) {
  const current = await getCurrentSession();
  if (!current) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter the 6-digit code." }, { status: 400 });
  }

  const merchant = await prisma.merchant.findUnique({
    where: { id: current.merchant.id },
    select: { twoFactorSecret: true, twoFactorEnabled: true },
  });
  if (!merchant?.twoFactorSecret) {
    return NextResponse.json(
      { error: "Start setup first to generate a secret." },
      { status: 409 },
    );
  }
  if (merchant.twoFactorEnabled) {
    return NextResponse.json({ error: "Two-factor authentication is already on." }, { status: 409 });
  }

  const secret = decodeTotpSecret(merchant.twoFactorSecret);
  if (!secret || !verifyTotp(secret, parsed.data.code)) {
    return NextResponse.json(
      { error: "That code did not match. Check your authenticator app and try again." },
      { status: 401 },
    );
  }

  const { codes, hashes } = generateRecoveryCodes(8);
  await prisma.merchant.update({
    where: { id: current.merchant.id },
    data: { twoFactorEnabled: true, twoFactorRecovery: JSON.stringify(hashes) },
  });
  await recordSecurityEvent({
    merchantId: current.merchant.id,
    type: "twofactor.enabled",
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent"),
    detail: "Recovery codes issued",
  });

  return NextResponse.json({ ok: true, recoveryCodes: codes });
}
