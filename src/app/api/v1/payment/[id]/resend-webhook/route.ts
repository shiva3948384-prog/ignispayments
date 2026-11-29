import { NextRequest, NextResponse, after } from "next/server";

import { authenticateApiRequest, toErrorResponse, ApiError } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { attemptDelivery, enqueueWebhook } from "@/lib/webhooks";

// POST /api/v1/payment/{id}/resend-webhook
//
// Re-queues an IPN for the payment's current status (Cryptomus-style "resend
// webhook"). Useful when a merchant endpoint was down and exhausted its retries.
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await authenticateApiRequest(req);
    const { id } = await ctx.params;

    const payment = await prisma.payment.findFirst({
      where: { id, merchantId: auth.merchantId },
    });
    if (!payment) throw new ApiError(404, "NOT_FOUND", "Payment not found.");
    if (!payment.callbackUrl) {
      throw new ApiError(
        400,
        "NO_CALLBACK_URL",
        "This payment was created without a callback_url, so there is nowhere to send a webhook.",
      );
    }

    const event = `payment.${payment.status}`;
    const deliveryId = await enqueueWebhook(payment, event);
    if (deliveryId) {
      try {
        after(() => attemptDelivery(deliveryId).catch(() => undefined));
      } catch {
        /* not in a request scope — the cron retries it */
      }
    }

    return NextResponse.json({
      ok: true,
      event,
      delivery_id: deliveryId,
      callback_url: payment.callbackUrl,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}