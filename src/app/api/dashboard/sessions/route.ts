import { NextRequest, NextResponse } from "next/server";
import {
  getCurrentSession,
  listSessions,
  revokeSession,
  revokeAllSessions,
  destroySession,
} from "@/lib/session";
import { recordSecurityEvent } from "@/lib/security-events";
import { clientIp } from "@/lib/ratelimit";

// GET /api/dashboard/sessions -> active sessions for the signed-in account.
export async function GET() {
  const current = await getCurrentSession();
  if (!current) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  const sessions = await listSessions(current.merchant.id);
  return NextResponse.json({
    currentSessionId: current.sessionId,
    sessions: sessions.map((s) => ({
      id: s.id,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      userAgent: s.userAgent,
    })),
  });
}

// POST /api/dashboard/sessions -> revoke one session, or every session.
//   { action: "revoke-all" }              -> sign out everywhere (incl. here)
//   { sessionId: "<id>" }                 -> revoke that one
export async function POST(req: NextRequest) {
  const current = await getCurrentSession();
  if (!current) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const input = (body ?? {}) as { action?: unknown; sessionId?: unknown };
  const ip = clientIp(req);
  const userAgent = req.headers.get("user-agent");

  if (input.action === "revoke-all") {
    const revoked = await revokeAllSessions(current.merchant.id);
    await recordSecurityEvent({
      merchantId: current.merchant.id,
      type: "session.revoked_all",
      ip,
      userAgent,
      detail: `${revoked} session(s) revoked`,
    });
    await destroySession();
    return NextResponse.json({ ok: true, revoked, signedOut: true });
  }

  if (typeof input.sessionId === "string") {
    const revoked = await revokeSession(current.merchant.id, input.sessionId);
    if (revoked === 0) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }
    await recordSecurityEvent({
      merchantId: current.merchant.id,
      type: "session.revoked",
      ip,
      userAgent,
      detail: `Session ${input.sessionId.slice(0, 8)} revoked`,
    });
    const isCurrent = input.sessionId === current.sessionId;
    if (isCurrent) await destroySession();
    return NextResponse.json({ ok: true, revoked, signedOut: isCurrent });
  }

  return NextResponse.json(
    { error: "Provide { action: 'revoke-all' } or { sessionId }." },
    { status: 400 },
  );
}