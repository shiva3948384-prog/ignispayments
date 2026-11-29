import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentSession, revokeAllSessions, destroySession } from "@/lib/session";
import { verifyPassword, hashPassword } from "@/lib/crypto";
import { recordSecurityEvent } from "@/lib/security-events";
import { clientIp } from "@/lib/ratelimit";

const Body = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, "New password must be at least 8 characters"),
});

// POST /api/dashboard/password -> change the password and invalidate every
// existing session (a compromised password must not keep any session alive).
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
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }
  if (parsed.data.currentPassword === parsed.data.newPassword) {
    return NextResponse.json(
      { error: "New password must differ from the current one." },
      { status: 400 },
    );
  }

  const merchant = await prisma.merchant.findUnique({
    where: { id: current.merchant.id },
    select: { passwordHash: true },
  });
  if (!merchant) {
    return NextResponse.json({ error: "Account not found" }, { status: 401 });
  }
  if (!(await verifyPassword(parsed.data.currentPassword, merchant.passwordHash))) {
    return NextResponse.json({ error: "Current password is incorrect." }, { status: 401 });
  }

  await prisma.merchant.update({
    where: { id: current.merchant.id },
    data: { passwordHash: await hashPassword(parsed.data.newPassword) },
  });

  const revoked = await revokeAllSessions(current.merchant.id);
  await recordSecurityEvent({
    merchantId: current.merchant.id,
    type: "password.changed",
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent"),
    detail: `${revoked} session(s) invalidated`,
  });
  await destroySession();

  return NextResponse.json({ ok: true, signedOut: true, revoked });
}