import type { Payment } from "@prisma/client";

import { enqueueWebhook } from "@/lib/webhooks";

export type PaymentTransition = {
  /** The payment in its NEW state, after the update was written. */
  payment: Payment;
  /** Status before this tick. */
  from: string;
  /** Status after this tick. */
  to: string;
};

/**
 * Single choke-point for "a payment changed status on-chain".
 *
 * Logs the transition, then enqueues an HMAC-signed IPN for the merchant's
 * `payment.callbackUrl` (a no-op when none is set). It deliberately does NOT
 * perform the HTTP request inline — the watcher tick collects the returned
 * delivery ids and flushes them with bounded concurrency, so a slow merchant
 * endpoint cannot stall the scan loop.
 *
 * @returns the new WebhookDelivery id, or null when there is nothing to send.
 */
export async function onPaymentTransition(t: PaymentTransition): Promise<string | null> {
  const { payment, from, to } = t;
  console.log(
    `[watcher] payment ${payment.id} ${from} -> ${to} ` +
      `(received ${payment.amountReceived} ${payment.symbol}, ` +
      `${payment.confirmations} conf)`,
  );

  // Never let a webhook failure break the watcher loop — the delivery row is
  // persisted first, so a crash here would still be retried by the tick.
  try {
    return await enqueueWebhook(payment, `payment.${to}`);
  } catch (err) {
    console.error(`[webhook] enqueue for ${payment.id} failed:`, (err as Error).message);
    return null;
  }
}
