import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { readTwoFactorChallenge, verifySecondFactor } from "@/lib/twofactor";
import { createSession } from "@/lib/session";
import { recordSecurityEvent } from "@/lib/security-events";
import { sendLoginNotification } from "@/lib/security-notify";
import { clientIp, noteStrike } from "@/lib/ratelimit";
import { checkRateLimit } from "@/lib/ratelimit-store";

const Body = z.object({
  challenge: z.string().min(1),
  code: z.string().min(1).max(32),
});

// POST /api/auth/2fa/verify — second step of a 2FA login.
export async function POST(req: NextRequest) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Challenge and code required" }, { status: 400 });
  }

  const ip = clientIp(req);
  const rl = await checkRateLimit(`2fa:${ip}`, 10, 5 * 60_000);
  if (!rl.allowed) {
    noteStrike(ip, 2);
    return NextResponse.json(
      { error: "Too many attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const merchantId = readTwoFactorChallenge(parsed.data.challenge);
  if (!merchantId) {
    return NextResponse.json(
      { error: "This verification link has expired. Sign in again." },
      { status: 401 },
    );
  }

  const userAgent = req.headers.get("user-agent");
  const result = await verifySecondFactor(merchantId, parsed.data.code);
  if (!result.ok) {
    noteStrike(ip, 1);
    await recordSecurityEvent({
      merchantId,
      type: "login.twofactor_failed",
      ip,
      userAgent,
    });
    return NextResponse.json({ error: "Invalid or expired code" }, { status: 401 });
  }

  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
    select: {
      id: true,
      email: true,
      name: true,
      emailVerified: true,
      twoFactorEnabled: true,
    },
  });
  if (!merchant) {
    return NextResponse.json({ error: "Account not found" }, { status: 401 });
  }

  await createSession(merchant.id, { userAgent, ip });
  await recordSecurityEvent({
    merchantId,
    type: "login.twofactor_success",
    ip,
    userAgent,
    detail: result.usedRecovery
      ? `Recovery code used (${result.remainingRecovery ?? 0} left)`
      : null,
  });
  if (result.usedRecovery) {
    await recordSecurityEvent({
      merchantId,
      type: "twofactor.recovery_used",
      ip,
      userAgent,
      detail: `${result.remainingRecovery ?? 0} recovery codes remaining`,
    });
  }
  await sendLoginNotification({
    to: merchant.email,
    name: merchant.name,
    ip,
    userAgent,
  });

  return NextResponse.json({ ok: true, merchant });
}