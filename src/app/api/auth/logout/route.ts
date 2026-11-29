import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession, destroySession } from "@/lib/session";
import { recordSecurityEvent } from "@/lib/security-events";
import { clientIp } from "@/lib/ratelimit";

export async function POST(req: NextRequest) {
  const current = await getCurrentSession().catch(() => null);
  await destroySession();
  if (current) {
    await recordSecurityEvent({
      merchantId: current.merchant.id,
      type: "logout",
      ip: clientIp(req),
      userAgent: req.headers.get("user-agent"),
    });
  }
  return NextResponse.json({ ok: true });
}