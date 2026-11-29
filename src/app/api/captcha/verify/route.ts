import { NextRequest, NextResponse } from "next/server";
import { verifyChallenge } from "@/lib/captcha";

// POST /api/captcha/verify
//
// Checks the proof-of-work (and, on the interactive tier, the chosen icon) and
// returns a short-lived, single-use result token for the auth routes.

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, code: "BAD_REQUEST", error: "Invalid JSON body" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const b = (body ?? {}) as { token?: unknown; counter?: unknown; picks?: unknown };
  const result = verifyChallenge(req, {
    token: b.token,
    counter: b.counter,
    picks: b.picks,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, code: result.code, error: result.error },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { ok: true, token: result.token },
    { headers: { "Cache-Control": "no-store" } },
  );
}