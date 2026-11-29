import { NextRequest, NextResponse, after } from "next/server";

import { canCancel } from "@/lib/cancel";
import { prisma } from "@/lib/db";
import { attemptDelivery, enqueueWebhook } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

// POST /api/pay/{id}/cancel — the buyer backs out of an unpaid invoice.
//
// Only possible while no funds have arrived. Sets the payment to `cancelled`,
// fires the merchant's `payment.cancelled` IPN, and returns the merchant's
// cancel_url (if any) so the checkout can send the buyer back.
export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

  let payment;
  try {
    payment = await prisma.payment.findUnique({ where: { id } });
  } catch (err) {
    console.error("cancel: database unavailable", err);
    return NextResponse.json(
      { error: "Service is busy. Please retry." },
      { status: 503, headers: { "Retry-After": "3", "Cache-Control": "no-store" } },
    );
  }

  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  if (payment.status === "cancelled") {
    return NextResponse.json(
      { ok: true, status: "cancelled", cancel_url: payment.cancelUrl },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!canCancel(payment.status, payment.amountReceived)) {
    return NextResponse.json(
      {
        error:
          "This payment can no longer be cancelled because funds have already been received.",
        status: payment.status,
      },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Compare-and-set so two concurrent cancels cannot both fire a webhook.
  const updated = await prisma.payment.updateMany({
    where: {
      id: payment.id,
      status: payment.status,
      amountReceived: payment.amountReceived,
    },
    data: { status: "cancelled", cancelledAt: new Date() },
  });

  if (updated.count === 0) {
    const fresh = await prisma.payment.findUnique({ where: { id: payment.id } });
    return NextResponse.json(
      {
        ok: fresh?.status === "cancelled",
        status: fresh?.status ?? payment.status,
        cancel_url: fresh?.cancelUrl ?? payment.cancelUrl,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const cancelled = { ...payment, status: "cancelled", cancelledAt: new Date() };
  try {
    const deliveryId = await enqueueWebhook(cancelled, "payment.cancelled");
    if (deliveryId) {
      try {
        after(() => attemptDelivery(deliveryId).catch(() => undefined));
      } catch {
        /* outside a request scope — the cron retries it */
      }
    }
  } catch (err) {
    console.error(`[cancel] webhook enqueue for ${payment.id} failed:`, (err as Error).message);
  }

  return NextResponse.json(
    { ok: true, status: "cancelled", cancel_url: payment.cancelUrl },
    { headers: { "Cache-Control": "no-store" } },
  );
}