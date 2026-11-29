import { NextRequest, NextResponse } from "next/server";
import { issueChallenge, type CaptchaPurpose } from "@/lib/captcha";

// POST /api/captcha/challenge
//
// Mints a fresh, stateless challenge for the visitor. The request's risk (IP
// strikes, rate, browser headers, attack tooling) decides whether it is the
// invisible proof-of-work tier or the interactive icon tier.

const PURPOSES: ReadonlySet<string> = new Set(["signup", "login", "admin"]);

export async function POST(req: NextRequest) {
  let purpose: unknown;
  try {
    purpose = (await req.json())?.purpose;
  } catch {
    purpose = "login";
  }

  const p: CaptchaPurpose = PURPOSES.has(String(purpose))
    ? (String(purpose) as CaptchaPurpose)
    : "login";

  const out = issueChallenge(req, p);

  if ("blockedSec" in out) {
    return NextResponse.json(
      {
        error: "Too many attempts from this network. Please try again later.",
        code: "BLOCKED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(out.blockedSec), "Cache-Control": "no-store" },
      },
    );
  }

  return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
}