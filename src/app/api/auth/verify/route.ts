import { NextRequest, NextResponse } from "next/server";

import { consumeVerificationToken } from "@/lib/email-verify";
import { clientIp } from "@/lib/ratelimit";
import { checkRateLimit } from "@/lib/ratelimit-store";

// POST /api/auth/verify { token } -> mark the merchant's email verified.
//
// The email link points at the /verify page (not this endpoint directly) so a
// link scanner that prefetches the URL cannot burn the one-time token.
export async function POST(req: NextRequest) {
  const rl = await checkRateLimit(`verify:${clientIp(req)}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const token =
    json && typeof json === "object" && typeof (json as { token?: unknown }).token === "string"
      ? (json as { token: string }).token
      : "";

  const result = await consumeVerificationToken(token);
  if (!result.ok) {
    return NextResponse.json(
      {
        error:
          result.reason === "expired"
            ? "This verification link has expired. Request a new one from the dashboard."
            : "This verification link is invalid or has already been used.",
        code: result.reason === "expired" ? "EXPIRED" : "INVALID",
      },
      { status: 400 },
    );
  }

  return NextResponse.json({ ok: true });
}