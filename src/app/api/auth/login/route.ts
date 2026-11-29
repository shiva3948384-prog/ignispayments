import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateMerchant } from "@/lib/merchants";
import { createSession } from "@/lib/session";
import {
  clientIp,
  noteStrike,
  strikeBlockRemaining,
} from "@/lib/ratelimit";
import { checkRateLimit } from "@/lib/ratelimit-store";
import { OverloadedError, TimeoutError } from "@/lib/resilience";
import { consumeCaptcha } from "@/lib/captcha";
import { prisma } from "@/lib/db";
import { createTwoFactorChallenge } from "@/lib/twofactor";
import { recordSecurityEvent } from "@/lib/security-events";
import { sendLoginNotification } from "@/lib/security-notify";
import { logEvent, requestIdFrom, maskIpForLog } from "@/lib/log";

const Body = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
  captchaToken: z.string().optional(),
});

export async function POST(req: NextRequest) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Email and password required" }, { status: 400 });
  }

  // Human verification first: a bot must not even reach the password check.
  const captcha = await consumeCaptcha(req, "login", parsed.data.captchaToken);
  if (!captcha.ok) {
    return NextResponse.json(
      { error: captcha.error, code: captcha.code },
      { status: 400 },
    );
  }

  // Blunt credential stuffing: 10 attempts per IP per 5 minutes.
  const ip = clientIp(req);
  const requestId = requestIdFrom(req);
  if (strikeBlockRemaining(ip) > 0) {
    return NextResponse.json(
      { error: "Too many login attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": "900" } },
    );
  }
  const rl = await checkRateLimit(`login:${ip}`, 10, 5 * 60_000);
  if (!rl.allowed) {
    noteStrike(ip, 2);
    logEvent("warn", "auth.login.rate_limited", {
      request_id: requestId,
      ip: maskIpForLog(ip),
    });
    return NextResponse.json(
      { error: "Too many login attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const userAgent = req.headers.get("user-agent");

  let merchant;
  try {
    merchant = await authenticateMerchant(parsed.data.email, parsed.data.password);
  } catch (err) {
    if (err instanceof OverloadedError) {
      return NextResponse.json(
        { error: "Server is busy. Please try again." },
        { status: 503, headers: { "Retry-After": String(err.retryAfterSec) } },
      );
    }
    if (err instanceof TimeoutError) {
      return NextResponse.json(
        { error: "Request timed out. Please try again." },
        { status: 503, headers: { "Retry-After": "2" } },
      );
    }
    console.error("login error", err);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
  if (!merchant) {
    // Wrong credentials are a signal; enough of them open a timed block.
    noteStrike(ip, 2);
    logEvent("warn", "auth.login.failed", {
      request_id: requestId,
      ip: maskIpForLog(ip),
    });
    // Record a failed attempt only when the email maps to a real account, so
    // the audit trail is useful without confirming which emails exist.
    try {
      const known = await prisma.merchant.findUnique({
        where: { email: parsed.data.email.trim().toLowerCase() },
        select: { id: true },
      });
      if (known) {
        await recordSecurityEvent({
          merchantId: known.id,
          type: "login.failed",
          ip,
          userAgent,
          detail: "Invalid password",
        });
      }
    } catch {
      /* best effort */
    }
    return NextResponse.json(
      { error: "Invalid email or password" },
      { status: 401 },
    );
  }

  // Second factor: when enabled, issue a short-lived signed challenge instead of
  // a session. The password was correct, but access is not granted yet.
  if (merchant.twoFactorEnabled) {
    await recordSecurityEvent({
      merchantId: merchant.id,
      type: "login.twofactor_required",
      ip,
      userAgent,
    });
    logEvent("info", "auth.login.2fa_required", {
      request_id: requestId,
      merchant_id: merchant.id,
    });
    return NextResponse.json(
      {
        ok: false,
        twoFactorRequired: true,
        challenge: createTwoFactorChallenge(merchant.id),
      },
      { status: 200 },
    );
  }

  await createSession(merchant.id, { userAgent, ip });
  await recordSecurityEvent({
    merchantId: merchant.id,
    type: "login.success",
    ip,
    userAgent,
  });
  await sendLoginNotification({
    to: merchant.email,
    name: merchant.name,
    ip,
    userAgent,
  });
  logEvent("info", "auth.login.success", {
    request_id: requestId,
    merchant_id: merchant.id,
  });
  return NextResponse.json({ ok: true, merchant });
}