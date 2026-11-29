import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/session";
import { listSecurityEvents } from "@/lib/security-events";

// GET /api/dashboard/security -> recent security activity for the account.
// Never returns secrets: only event type, hashed IP, user agent and timestamps.
export async function GET() {
  const current = await getCurrentSession();
  if (!current) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  const events = await listSecurityEvents(current.merchant.id, 50);
  return NextResponse.json({
    events: events.map((e) => ({
      id: e.id,
      type: e.type,
      detail: e.detail,
      userAgent: e.userAgent,
      createdAt: e.createdAt.toISOString(),
    })),
  });
}