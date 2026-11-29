import { NextResponse } from "next/server";

import { getCurrentMerchant } from "@/lib/session";
import { issueVerification, sendVerificationEmail } from "@/lib/email-verify";
import { checkRateLimit } from "@/lib/ratelimit-store";

// POST /api/auth/resend-verification -> email a fresh verification link.
export async function POST() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  if (merchant.emailVerified) {
    return NextResponse.json({ ok: true, alreadyVerified: true });
  }

  // At most 5 resends per hour per merchant.
  const rl = await checkRateLimit(`resend-verify:${merchant.id}`, 5, 60 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const { url } = await issueVerification(merchant);
  const sent = await sendVerificationEmail(merchant, url);
  if (!sent.ok) {
    return NextResponse.json(
      { error: "Could not send the email right now. Please try again shortly." },
      { status: 502 },
    );
  }
  return NextResponse.json({ ok: true, sent: true });
}