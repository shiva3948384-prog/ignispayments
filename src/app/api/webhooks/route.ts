import { NextResponse } from "next/server";

import { getCurrentMerchant } from "@/lib/session";
import { ensureWebhookSecret, listDeliveries } from "@/lib/webhooks";

// GET /api/webhooks -> the merchant's signing secret + recent delivery log.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const secret = await ensureWebhookSecret(merchant.id);
  const rows = await listDeliveries(merchant.id, 50);

  // Never ship the raw stored payload blob to the browser; the useful columns
  // are enough to render the log.
  const deliveries = rows.map((d) => ({
    id: d.id,
    paymentId: d.paymentId,
    event: d.event,
    url: d.url,
    status: d.status,
    attempts: d.attempts,
    maxAttempts: d.maxAttempts,
    responseStatus: d.responseStatus,
    error: d.error,
    nextAttemptAt: d.nextAttemptAt,
    deliveredAt: d.deliveredAt,
    createdAt: d.createdAt,
  }));

  return NextResponse.json({ secret, deliveries });
}
