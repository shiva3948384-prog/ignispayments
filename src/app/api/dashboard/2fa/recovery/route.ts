import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentSession } from "@/lib/session";
import { verifyPassword } from "@/lib/crypto";
import { generateRecoveryCodes } from "@/lib/totp";
import { recordSecurityEvent } from "@/lib/security-events";
import { clientIp } from "@/lib/ratelimit";

const Body = z.object({ password: z.string().min(1) });

// POST /api/dashboard/2fa/recovery
//
// Issues a fresh set of one-time recovery codes, replacing the old ones. Requires
// the account password, since it is a security-sensitive action.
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
    return NextResponse.json({ error: "Password is required." }, { status: 400 });
  }

  const merchant = await prisma.merchant.findUnique({
    where: { id: current.merchant.id },
    select: { passwordHash: true, twoFactorEnabled: true },
  });
  if (!merchant?.twoFactorEnabled) {
    return NextResponse.json(
      { error: "Enable two-factor authentication first." },
      { status: 409 },
    );
  }
  if (!(await verifyPassword(parsed.data.password, merchant.passwordHash))) {
    return NextResponse.json({ error: "Password is incorrect." }, { status: 401 });
  }

  const { codes, hashes } = generateRecoveryCodes(8);
  await prisma.merchant.update({
    where: { id: current.merchant.id },
    data: { twoFactorRecovery: JSON.stringify(hashes) },
  });
  await recordSecurityEvent({
    merchantId: current.merchant.id,
    type: "twofactor.enabled",
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent"),
    detail: "Recovery codes regenerated",
  });

  return NextResponse.json({ ok: true, recoveryCodes: codes });
}
