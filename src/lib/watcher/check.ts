import type { Payment } from "@prisma/client";

import { findCurrency } from "@/lib/currencies";
import { prisma } from "@/lib/db";
import { evaluatePayment, isWatchedStatus } from "./evaluate";
import { onPaymentTransition } from "./events";
import { adapterFor } from "./index";

/**
 * On-demand chain check for a single payment.
 *
 * The hosted checkout polls the status endpoint every 3 s. Instead of waiting
 * for a background watcher tick, the status endpoint calls this so the buyer
 * sees "processing" within seconds of the transaction hitting the chain.
 *
 * Cost control:
 *   * at most one check per payment per `LIVE_CHECK_INTERVAL_MS`;
 *   * concurrent requests inside the same isolate share one in-flight promise;
 *   * a compare-and-set claim on `lastCheckedAt` stops two isolates from both
 *     hitting the RPC for the same invoice;
 *   * the chain tip is only fetched once funds actually appear.
 */
export const LIVE_CHECK_INTERVAL_MS = 3000;

/**
 * A buyer pressing "check now" may jump the 3 s poll queue, but never faster
 * than this. It stops rapid repeat clicks (or a stuck finger) from hammering
 * the public RPC while the check still feels instant.
 */
export const MANUAL_CHECK_INTERVAL_MS = 1000;

export type SyncResult = {
  payment: Payment;
  changed: boolean;
  /** New webhook delivery to flush, when the status transitioned. */
  webhookId: string | null;
};

const inflight = new Map<string, Promise<SyncResult>>();

/**
 * True when this payment is worth checking right now (live + past throttle).
 *
 * `force` (a manual "check now") swaps the 3 s throttle for the 1 s manual
 * floor. Either way this never touches chains that cannot change: terminal
 * statuses are filtered by `isWatchedStatus`.
 */
export function isCheckDue(
  payment: Payment,
  now = Date.now(),
  force = false,
): boolean {
  if (!isWatchedStatus(payment.status)) return false;
  const last = payment.lastCheckedAt?.getTime() ?? 0;
  const interval = force ? MANUAL_CHECK_INTERVAL_MS : LIVE_CHECK_INTERVAL_MS;
  return now - last >= interval;
}

export function syncPayment(payment: Payment): Promise<SyncResult> {
  const running = inflight.get(payment.id);
  if (running) return running;

  const task = runCheck(payment).finally(() => {
    inflight.delete(payment.id);
  });
  inflight.set(payment.id, task);
  return task;
}

async function runCheck(payment: Payment): Promise<SyncResult> {
  const unchanged: SyncResult = { payment, changed: false, webhookId: null };

  if (!isWatchedStatus(payment.status)) return unchanged;

  const currency = findCurrency(payment.currencyId);
  if (!currency) return unchanged;
  const adapter = adapterFor(currency);
  if (!adapter) return unchanged;

  // Claim the check. If another request (or isolate) already stamped
  // `lastCheckedAt`, `count` is 0 and we simply return what we have.
  let claimed = 0;
  try {
    const res = await prisma.payment.updateMany({
      where: { id: payment.id, lastCheckedAt: payment.lastCheckedAt ?? null },
      data: { lastCheckedAt: new Date() },
    });
    claimed = res.count;
  } catch {
    claimed = 0;
  }
  if (claimed === 0) return unchanged;

  try {
    const reading = await adapter.getReading(currency, payment.address, null);
    // No funds yet -> confirmations are irrelevant, skip the tip request.
    const tipHeight = reading.balance > 0n ? await adapter.getHeight(currency) : null;

    const evaluation = evaluatePayment({
      payment,
      currency,
      reading,
      tipHeight,
    });

    if (!evaluation.changed) return unchanged;

    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: evaluation.status,
        confirmations: evaluation.confirmations,
        amountReceived: evaluation.amountReceived,
        txid: evaluation.txid,
        detectedHeight: evaluation.detectedHeight,
        lastCheckedAt: new Date(),
      },
    });

    let webhookId: string | null = null;
    if (evaluation.status !== payment.status) {
      webhookId = await onPaymentTransition({
        payment: updated,
        from: payment.status,
        to: evaluation.status,
      });
    }

    return { payment: updated, changed: true, webhookId };
  } catch (err) {
    // The claim already moved `lastCheckedAt` forward, so one failed RPC just
    // delays the next attempt by the throttle window instead of hammering.
    console.error(
      `[check] ${payment.id} (${payment.currencyId}/${payment.address}) failed: ` +
        (err as Error).message,
    );
    return unchanged;
  }
}

/**
 * Best-effort on-demand sync for a freshly-loaded batch of payments.
 *
 * Used by merchant-facing pages (the dashboard payments list) so that opening
 * the dashboard re-reads the deposit addresses on-chain for the newest open
 * invoices — the same "check while someone is looking" model as the checkout,
 * with no always-on watcher.
 *
 * Cost control: only rows that are still watched AND past the poll throttle are
 * considered, at most `limit` of them, with bounded concurrency. It never
 * throws; a failed read simply leaves that row at the value the caller already
 * has.
 *
 * @returns map of payment id -> latest row, for the rows that were re-read.
 */
export async function syncPaymentsDue(
  payments: Payment[],
  limit = 8,
  concurrency = 4,
): Promise<Map<string, Payment>> {
  const due = payments.filter((p) => isCheckDue(p)).slice(0, limit);
  const updated = new Map<string, Payment>();
  if (due.length === 0) return updated;

  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < due.length) {
      const payment = due[cursor++];
      try {
        const res = await syncPayment(payment);
        updated.set(payment.id, res.payment);
      } catch {
        /* best effort — keep whatever the caller already had */
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, due.length) }, () => worker()),
  );
  return updated;
}