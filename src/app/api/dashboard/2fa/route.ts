import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentSession, revokeAllSessions, destroySession } from "@/lib/session";
import { verifyPassword } from "@/lib/crypto";
import { verifySecondFactor } from "@/lib/twofactor";
import { recordSecurityEvent } from "@/lib/security-events";
import { clientIp } from "@/lib/ratelimit";

// GET /api/dashboard/2fa -> current 2FA state for the signed-in account.
export async function GET() {
  const current = await getCurrentSession();
  if (!current) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  const merchant = await prisma.merchant.findUnique({
    where: { id: current.merchant.id },
    select: { twoFactorEnabled: true, twoFactorRecovery: true, twoFactorSecret: true },
  });
  let remaining = 0;
  try {
    const arr = merchant?.twoFactorRecovery ? JSON.parse(merchant.twoFactorRecovery) : [];
    remaining = Array.isArray(arr) ? arr.length : 0;
  } catch {
    remaining = 0;
  }
  return NextResponse.json({
    enabled: Boolean(merchant?.twoFactorEnabled),
    pending: Boolean(merchant?.twoFactorSecret && !merchant?.twoFactorEnabled),
    recoveryCodesRemaining: remaining,
  });
}

const DisableBody = z.object({
  password: z.string().min(1),
  code: z.string().min(1).max(32).optional(),
});

// DELETE /api/dashboard/2fa -> turn 2FA off. Requires the account password and,
// when 2FA is active, a valid current code (TOTP or recovery).
export async function DELETE(req: NextRequest) {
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
  const parsed = DisableBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Password is required." }, { status: 400 });
  }

  const merchant = await prisma.merchant.findUnique({
    where: { id: current.merchant.id },
    select: { passwordHash: true, twoFactorEnabled: true },
  });
  if (!merchant) {
    return NextResponse.json({ error: "Account not found" }, { status: 401 });
  }
  if (!(await verifyPassword(parsed.data.password, merchant.passwordHash))) {
    return NextResponse.json({ error: "Password is incorrect." }, { status: 401 });
  }
  if (merchant.twoFactorEnabled) {
    if (!parsed.data.code) {
      return NextResponse.json({ error: "Enter a current code to disable 2FA." }, { status: 400 });
    }
    const ok = await verifySecondFactor(current.merchant.id, parsed.data.code);
    if (!ok.ok) {
      return NextResponse.json({ error: "Invalid or expired code." }, { status: 401 });
    }
  }

  await prisma.merchant.update({
    where: { id: current.merchant.id },
    data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorRecovery: null },
  });
  // A security downgrade invalidates every existing session.
  const revoked = await revokeAllSessions(current.merchant.id);
  await recordSecurityEvent({
    merchantId: current.merchant.id,
    type: "twofactor.disabled",
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent"),
    detail: `${revoked} session(s) invalidated`,
  });
  await destroySession();
  return NextResponse.json({ ok: true, signedOut: true });
}
