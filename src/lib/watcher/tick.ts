import { chainKey } from "@/lib/chains";
import { findCurrency } from "@/lib/currencies";
import { prisma } from "@/lib/db";
import { runSweepTick } from "@/lib/sweep";
import { attemptDeliveriesBatch, processDueDeliveries } from "@/lib/webhooks";
import { evaluatePayment, WATCHED_STATUSES } from "./evaluate";
import { onPaymentTransition } from "./events";
import { adapterFor } from "./index";

// Safety valve: never scan more than this many invoices in a single tick.
const BATCH_SIZE = 250;

// Max simultaneous outbound webhook deliveries started by a single tick.
const WEBHOOK_CONCURRENCY = 5;

export type TickSummary = {
  scanned: number;
  updated: number;
  finished: number;
  expired: number;
  errors: number;
  /** First-attempt webhooks delivered for transitions during this tick. */
  webhooksSent: number;
  /** Pending merchant webhooks retried during this tick. */
  webhooksRetried: number;
  /** Deposits auto-swept to the merchant wallet during this tick. */
  swept: number;
  /** Previously-broadcast sweeps confirmed during this tick. */
  sweepsConfirmed: number;
};

/** Run `fn`, returning null instead of throwing. */
async function tryOr<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

/**
 * One full pass over every open payment.
 *
 * For each invoice we read the deposit address balance from its chain and then
 * derive the new status (see `evaluatePayment` for the exact-amount rules):
 *
 *   waiting        -> nothing received yet (or under the dust threshold)
 *   partially_paid -> something received, but less than requested
 *   confirming     -> exact amount received, waiting for minConfirmations
 *   finished       -> exact amount received AND minConfirmations reached
 *   overpaid       -> more than the requested amount arrived
 *   underpaid      -> less than requested arrived and the invoice window closed
 *   expired        -> nothing received and the invoice TTL elapsed
 *
 * Confirmations are measured from `detectedHeight`: for chains that expose the
 * paying tx we use the tx's real block height; otherwise we stamp the height at
 * which the balance first appeared. This keeps the number honest without an
 * indexer.
 */
export async function runWatcherTick(): Promise<TickSummary> {
  const summary: TickSummary = {
    scanned: 0,
    updated: 0,
    finished: 0,
    expired: 0,
    errors: 0,
    webhooksSent: 0,
    webhooksRetried: 0,
    swept: 0,
    sweepsConfirmed: 0,
  };

  // Order by least-recently-checked so a large backlog can never starve fresh
  // invoices (rows start with lastCheckedAt = null, which sorts first).
  const payments = await prisma.payment.findMany({
    where: { status: { in: [...WATCHED_STATUSES] } },
    orderBy: [{ lastCheckedAt: "asc" }, { createdAt: "asc" }],
    take: BATCH_SIZE,
  });

  const now = Date.now();
  // The chain tip is shared by every invoice on the same network; fetch once.
  const heightCache = new Map<string, number | null>();
  // Delivery ids enqueued by transitions this tick, flushed after the scan.
  const pendingWebhookIds: string[] = [];

  for (const payment of payments) {
    summary.scanned++;

    const currency = findCurrency(payment.currencyId);
    if (!currency) continue;

    const expired = payment.expiresAt.getTime() <= now;
    const adapter = adapterFor(currency);

    // Defensive: every supported currency has an adapter today, but if one is
    // ever missing only expiry can apply.
    if (!adapter) {
      if (expired && payment.status === "waiting") {
        const updated = await prisma.payment.update({
          where: { id: payment.id },
          data: { status: "expired", lastCheckedAt: new Date() },
        });
        summary.expired++;
        const wid = await onPaymentTransition({ payment: updated, from: "waiting", to: "expired" });
        if (wid) pendingWebhookIds.push(wid);
      }
      continue;
    }

    try {
      const cacheKey = chainKey(currency);
      let height = heightCache.get(cacheKey);
      if (height === undefined) {
        height = await tryOr(() => adapter.getHeight(currency));
        heightCache.set(cacheKey, height);
      }

      const reading = await adapter.getReading(currency, payment.address, height);
      const evaluation = evaluatePayment({
        payment,
        currency,
        reading,
        tipHeight: height,
      });

      const { status, confirmations, amountReceived, txid } = evaluation;
      const detectedHeight = evaluation.detectedHeight;

      const changed = evaluation.changed;

      if (!changed) {
        await prisma.payment.update({
          where: { id: payment.id },
          data: { lastCheckedAt: new Date() },
        });
        continue;
      }

      const updated = await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status,
          confirmations,
          amountReceived,
          txid,
          detectedHeight: detectedHeight ?? null,
          lastCheckedAt: new Date(),
        },
      });

      summary.updated++;
      if (status === "finished") summary.finished++;
      if (status === "expired") summary.expired++;

      if (status !== payment.status) {
        const wid = await onPaymentTransition({ payment: updated, from: payment.status, to: status });
        if (wid) pendingWebhookIds.push(wid);
      }
    } catch (err) {
      summary.errors++;
      console.error(
        `[watcher] ${payment.id} (${payment.currencyId}/${payment.address}) failed: ` +
          (err as Error).message,
      );
      await tryOr(() =>
        prisma.payment.update({
          where: { id: payment.id },
          data: { lastCheckedAt: new Date() },
        }),
      );
    }
  }

  // Flush the first-attempt webhooks for transitions we just wrote, with bounded
  // concurrency, then retry anything whose backoff window has elapsed. Both run
  // even on quiet ticks so retries keep making progress.
  if (pendingWebhookIds.length > 0) {
    const sent = await tryOr(() =>
      attemptDeliveriesBatch(pendingWebhookIds, WEBHOOK_CONCURRENCY),
    );
    summary.webhooksSent = sent?.succeeded ?? 0;
  }
  const retries = await tryOr(() =>
    processDueDeliveries(undefined, WEBHOOK_CONCURRENCY),
  );
  summary.webhooksRetried = retries?.attempted ?? 0;

  // Confirm broadcast sweeps and (when enabled) sweep fresh deposits.
  const sweeps = await tryOr(() => runSweepTick());
  summary.swept = sweeps?.swept ?? 0;
  summary.sweepsConfirmed = sweeps?.confirmed ?? 0;

  return summary;
}
