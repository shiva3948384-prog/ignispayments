import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createAdminSession,
  isAdminEnabled,
  verifyAdminCredentials,
} from "@/lib/admin-auth";
import { rateLimit, clientIp, noteStrike, strikeBlockRemaining } from "@/lib/ratelimit";
import { consumeCaptcha } from "@/lib/captcha";

const Body = z.object({
  email: z.string().min(1).max(200),
  password: z.string().min(1),
  captchaToken: z.string().optional(),
});

// POST /api/admin/login — email + password operator sign-in.
export async function POST(req: NextRequest) {
  if (!isAdminEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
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
      { error: "Email and password are required" },
      { status: 400 },
    );
  }

  // Human verification first.
  const captcha = await consumeCaptcha(req, "admin", parsed.data.captchaToken);
  if (!captcha.ok) {
    return NextResponse.json(
      { error: captcha.error, code: captcha.code },
      { status: 400 },
    );
  }

  // Blunt brute force: 8 attempts per IP per 5 minutes.
  const ip = clientIp(req);
  if (strikeBlockRemaining(ip) > 0) {
    return NextResponse.json(
      { error: "Too many attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": "900" } },
    );
  }
  const rl = rateLimit(`admin-login:${ip}`, 8, 5 * 60_000);
  if (!rl.allowed) {
    noteStrike(ip, 2);
    return NextResponse.json(
      { error: "Too many attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  if (!verifyAdminCredentials(parsed.data.email, parsed.data.password)) {
    noteStrike(ip, 2);
    // Deliberately identical message whether the email or password was wrong.
    return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
  }

  await createAdminSession();
  return NextResponse.json({ ok: true });
}
