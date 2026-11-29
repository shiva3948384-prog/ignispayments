import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { registerMerchant, EMAIL_RE } from "@/lib/merchants";
import { createApiKey } from "@/lib/apikeys";
import { createSession } from "@/lib/session";
import { prisma } from "@/lib/db";
import { clientIp } from "@/lib/ratelimit";
import { checkRateLimit } from "@/lib/ratelimit-store";
import { consumeCaptcha } from "@/lib/captcha";
import { issueVerification, sendVerificationEmail } from "@/lib/email-verify";

const Body = z.object({
  email: z.string().trim().regex(EMAIL_RE, "Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z
    .string({ required_error: "Store / business name is required" })
    .trim()
    .min(2, "Store / business name must be at least 2 characters")
    .max(80, "Store / business name is too long"),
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
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  // Human verification must pass before anything touches the database.
  const captcha = await consumeCaptcha(req, "signup", parsed.data.captchaToken);
  if (!captcha.ok) {
    return NextResponse.json(
      { error: captcha.error, code: captcha.code },
      { status: 400 },
    );
  }

  // Signup spam guard: 5 new accounts per IP per hour.
  const rl = await checkRateLimit(`signup:${clientIp(req)}`, 5, 60 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many signups from this address. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  try {
    const merchant = await registerMerchant(
      parsed.data.email,
      parsed.data.password,
      parsed.data.name,
    );

    // Give every new merchant one working API key so they can start
    // immediately. Never fail the whole signup if key creation hiccups — the
    // merchant can generate one from the dashboard.
    let firstApiKey: { apiKey: string } | null = null;
    try {
      const key = await createApiKey(merchant.id, "Default");
      firstApiKey = { apiKey: key.apiKey };
    } catch (keyErr) {
      console.error("signup: api key creation failed", (keyErr as Error).message);
    }

    await createSession(merchant.id);

    // Email a one-time verification link. Best-effort: if email is not
    // configured (or temporarily down) the account still exists and the
    // merchant can resend from the dashboard.
    let emailVerificationSent = false;
    try {
      const { url } = await issueVerification(merchant);
      const sent = await sendVerificationEmail(merchant, url);
      emailVerificationSent = sent.ok;
    } catch (err) {
      console.error("signup: verification email failed", (err as Error).message);
    }

    return NextResponse.json({
      ok: true,
      merchant,
      firstApiKey,
      emailVerificationSent,
    });
  } catch (err) {
    if (err instanceof Error && err.message === "NAME_REQUIRED") {
      return NextResponse.json(
        { error: "Store / business name is required" },
        { status: 400 },
      );
    }
    if (err instanceof Error && err.message === "EMAIL_TAKEN") {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 },
      );
    }
    // Race: a concurrent signup with the same email may have won between the
    // existence check and the insert. Re-check before reporting a 500.
    try {
      const normalized = parsed.data.email.trim().toLowerCase();
      const existing = await prisma.merchant.findUnique({
        where: { email: normalized },
        select: { id: true },
      });
      if (existing) {
        return NextResponse.json(
          { error: "An account with this email already exists" },
          { status: 409 },
        );
      }
    } catch {
      // ignore — fall through to the generic error below
    }
    console.error("signup error", err);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
