import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/db";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { OverloadedError, TimeoutError } from "@/lib/resilience";
import { attemptDelivery } from "@/lib/webhooks";
import { isCheckDue, syncPayment } from "@/lib/watcher/check";
import { syncPayinPayment } from "@/lib/payin/poll";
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
    });

    if (!payment) {
      return NextResponse.json(
        { error: "Payment not found" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    // Separate lookup: the edge PostgREST shim handles a plain merchant read
    // better than a relation include on the hot checkout path.
    const merchant = await prisma.merchant
      .findUnique({ where: { id: payment.merchantId }, select: { name: true } })
      .catch(() => null);

    // Pull the latest on-chain state while the buyer is watching. The include
    // above is kept separately: `syncPayment` returns a bare row, so the
    // merchant name is merged back in instead of costing another round-trip.
    let current = payment;
    let checked = false;
    let payinReceived: string | null = null;
    if (payment.provider === "changenow") {
      // Cross-chain orders settle at the provider; poll the order instead of a
      // local deposit address.
      const synced = await syncPayinPayment(payment, { force });
      current = synced.payment;
      payinReceived = synced.payinReceived ?? null;
      checked = true;
      if (synced.webhookId) {
        const deliveryId = synced.webhookId;
        try {
          after(() => attemptDelivery(deliveryId).catch(() => undefined));
        } catch {
          /* not in a request scope (e.g. static render) — the cron retries it */
        }
      }
    } else if (isCheckDue(payment, Date.now(), force)) {
      const synced = await syncPayment(payment);
      current = synced.payment;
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
    // soon as it is seen. Cross-chain settlements already arrive at the
    // settlement address, so they are never swept again.
    if (!current.provider && current.status === "finished" && !current.settledAt) {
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
        address: current.payinAddress ?? current.address,
        confirmations: current.confirmations,
        txid: current.txid,
        order_id: current.orderId,
        success_url: current.successUrl,
        // The buyer's own USDT-BEP20 refund address, if they supplied one.
        refund_address: current.refundAddress,
        merchant:
          merchant?.name && !/demo/i.test(merchant.name) ? merchant.name : null,
        expires_at: current.expiresAt.toISOString(),
        provider: current.provider ?? null,
        provider_status: current.providerStatus ?? null,
        payin_currency: current.payinSymbol ?? null,
        payin_currency_id: current.payinCurrencyId ?? null,
        payin_network: current.payinNetwork ?? null,
        payin_amount: current.payinAmount ?? null,
        payin_extra_id: current.payinExtraId ?? null,
        payin_address: current.payinAddress ?? null,
        payin_received: payinReceived,
        provider_ref: current.providerRef ?? null,
        expected_usdt: current.provider ? current.amount : null,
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
