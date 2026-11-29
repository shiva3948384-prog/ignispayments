import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/db";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { OverloadedError, TimeoutError } from "@/lib/resilience";
import { attemptDelivery } from "@/lib/webhooks";
import { isCheckDue, syncPayment } from "@/lib/watcher/check";
import { scheduleConsolidation } from "@/lib/sweep/consolidate";

// GET /api/pay/{id} — public status feed for the hosted checkout page.
// Returns only what a buyer may see (no merchant credentials).
//
// The checkout page polls this every 3 seconds, so it is the hottest read path
// in the app. Between polls we re-read the deposit address on-chain (throttled
// per payment) so a fresh transaction shows up as "processing" within seconds,
// without needing a 24/7 background worker. It is rate-limited per IP and fails
// gracefully (503 + retry) when the database is saturated instead of piling up.
//
// `?force=1` (the "check now" button on the checkout page) bypasses the 3 s
// poll throttle — down to a 1 s floor — so a buyer who just paid gets an answer
// immediately instead of waiting for the next poll.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const rl = rateLimit(`pay:${clientIp(req)}`, 600, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const force = req.nextUrl.searchParams.get("force") === "1";

  try {
    const { id } = await ctx.params;

    const payment = await prisma.payment.findUnique({
      where: { id },
      include: { merchant: { select: { name: true } } },
    });

    if (!payment) {
      return NextResponse.json(
        { error: "Payment not found" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    // Pull the latest on-chain state while the buyer is watching. The include
    // above is kept separately: `syncPayment` returns a bare row, so the
    // merchant name is merged back in instead of costing another round-trip.
    let current = payment;
    let checked = false;
    if (isCheckDue(payment, Date.now(), force)) {
      const synced = await syncPayment(payment);
      current = { ...synced.payment, merchant: payment.merchant };
      checked = true;
      if (synced.webhookId) {
        const deliveryId = synced.webhookId;
        try {
          after(() => attemptDelivery(deliveryId).catch(() => undefined));
        } catch {
          /* not in a request scope (e.g. static render) — the cron retries it */
        }
      }
    }

    // A confirmed USDT deposit is consolidated to the operator's address as
    // soon as it is seen. Best-effort: the cron also picks it up.
    if (current.status === "finished" && !current.settledAt) {
      try {
        after(() => scheduleConsolidation(current));
      } catch {
        /* not in a request scope */
      }
    }

    return NextResponse.json(
      {
        payment_id: current.id,
        status: current.status,
        amount: current.amount,
        amount_received: current.amountReceived,
        currency: current.symbol,
        currency_id: current.currencyId,
        network: current.network,
        address: current.address,
        confirmations: current.confirmations,
        txid: current.txid,
        order_id: current.orderId,
        success_url: current.successUrl,
        // The buyer's own USDT-BEP20 refund address, if they supplied one.
        refund_address: current.refundAddress,
        merchant: current.merchant?.name ?? null,
        expires_at: current.expiresAt.toISOString(),
        /** True when this response walked the chain (vs. a cached status read). */
        checked,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof OverloadedError) {
      return NextResponse.json(
        { error: "Server is busy" },
        { status: 503, headers: { "Retry-After": String(err.retryAfterSec) } },
      );
    }
    if (err instanceof TimeoutError) {
      return NextResponse.json(
        { error: "Request timed out" },
        { status: 503, headers: { "Retry-After": "2" } },
      );
    }
    console.error("pay status error", err);
    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
