// Outbound merchant webhooks (IPN).
//
// Every payment status change is POSTed to the merchant's callback_url as JSON,
// signed with that merchant's webhook secret:
//
//   X-IgnisPayments-Signature: sha256=<hmac_sha256(rawBody, webhookSecret)>
//
// Delivery is at-least-once with exponential-ish backoff. Each attempt is a row
// in WebhookDelivery so retries survive restarts and are visible in the dashboard.

import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  hexToBytes,
  randomBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";
import type { Payment, WebhookDelivery } from "@prisma/client";

import { prisma } from "./db";
import { isAllowedOutboundUrl } from "./urls";

const REQUEST_TIMEOUT_MS = 10_000;

// Backoff between attempts (index = attempts already made - 1).
const RETRY_SCHEDULE_MS = [
  60_000, // 1m
  5 * 60_000, // 5m
  15 * 60_000, // 15m
  60 * 60_000, // 1h
  3 * 60 * 60_000, // 3h
  6 * 60 * 60_000, // 6h
  12 * 60 * 60_000, // 12h
  24 * 60 * 60_000, // 24h
];

export const MAX_ATTEMPTS = RETRY_SCHEDULE_MS.length;

export function nextAttemptDelay(attempts: number): number {
  const index = Math.min(Math.max(attempts - 1, 0), RETRY_SCHEDULE_MS.length - 1);
  return RETRY_SCHEDULE_MS[index];
}

export function generateWebhookSecret(): string {
  return `whsec_${bytesToHex(randomBytes(24))}`;
}

/** Return the merchant's webhook secret, generating one if it doesn't exist yet. */
export async function ensureWebhookSecret(merchantId: string): Promise<string> {
  const existing = await prisma.merchant.findUnique({
    where: { id: merchantId },
    select: { webhookSecret: true },
  });
  if (!existing) throw new Error("Merchant not found");
  if (existing.webhookSecret) return existing.webhookSecret;

  const secret = generateWebhookSecret();
  await prisma.merchant.updateMany({
    where: { id: merchantId, webhookSecret: "" },
    data: { webhookSecret: secret },
  });
  const updated = await prisma.merchant.findUniqueOrThrow({
    where: { id: merchantId },
    select: { webhookSecret: true },
  });
  return updated.webhookSecret;
}

export type WebhookPayload = {
  event: string;
  payment_id: string;
  order_id: string | null;
  status: string;
  amount: string;
  amount_received: string;
  currency: string;
  currency_id: string;
  network: string;
  address: string;
  txid: string | null;
  confirmations: number;
  created_at: string;
  updated_at: string;
  /** Cross-chain pay-in details (null for native on-chain payments). */
  provider: string | null;
  payin_currency: string | null;
  payin_currency_id: string | null;
  payin_network: string | null;
  payin_address: string | null;
  payin_amount: string | null;
  payin_extra_id: string | null;
  expected_usdt: string | null;
};

export function buildPayload(
  payment: Payment,
  event: string,
  extra?: Record<string, unknown>,
): WebhookPayload & Record<string, unknown> {
  return {
    event,
    payment_id: payment.id,
    order_id: payment.orderId,
    status: payment.status,
    amount: payment.amount,
    amount_received: payment.amountReceived,
    currency: payment.symbol,
    currency_id: payment.currencyId,
    network: payment.network,
    address: payment.payinAddress ?? payment.address,
    txid: payment.txid,
    confirmations: payment.confirmations,
    created_at: payment.createdAt.toISOString(),
    updated_at: payment.updatedAt.toISOString(),
    provider: payment.provider ?? null,
    payin_currency: payment.payinSymbol ?? null,
    payin_currency_id: payment.payinCurrencyId ?? null,
    payin_network: payment.payinNetwork ?? null,
    payin_address: payment.payinAddress ?? null,
    payin_amount: payment.payinAmount ?? null,
    payin_extra_id: payment.payinExtraId ?? null,
    expected_usdt: payment.provider ? payment.amount : null,
    ...(extra ?? {}),
  };
}

/** HMAC-SHA256 (hex) of the raw request body. */
export function signPayload(secret: string, body: string): string {
  return bytesToHex(hmac(sha256, utf8ToBytes(secret), utf8ToBytes(body)));
}

/** Constant-time byte comparison (lengths are public here, so no early-exit leak). */
function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Constant-time verification of a `sha256=<hex>` signature header. */
export function verifySignature(secret: string, body: string, signature: string): boolean {
  const provided = signature.replace(/^sha256=/, "").trim().toLowerCase();
  const expected = signPayload(secret, body);
  if (provided.length !== expected.length) return false;
  try {
    return timingSafeEqualBytes(hexToBytes(provided), hexToBytes(expected));
  } catch {
    return false;
  }
}

/** Create a pending delivery for a payment status change (null if no callback_url). */
export async function enqueueWebhook(
  payment: Payment,
  event: string,
  extra?: Record<string, unknown>,
): Promise<string | null> {
  if (!payment.callbackUrl) return null;
  await ensureWebhookSecret(payment.merchantId);
  const delivery = await prisma.webhookDelivery.create({
    data: {
      merchantId: payment.merchantId,
      paymentId: payment.id,
      event,
      url: payment.callbackUrl,
      payload: JSON.stringify(buildPayload(payment, event, extra)),
      nextAttemptAt: new Date(),
    },
    select: { id: true },
  });
  return delivery.id;
}

/** Perform one delivery attempt and persist the outcome. */
export async function attemptDelivery(id: string): Promise<WebhookDelivery> {
  const delivery = await prisma.webhookDelivery.findUnique({ where: { id } });
  if (!delivery) throw new Error("Delivery not found");
  if (delivery.status !== "pending") return delivery;

  // Re-validate before every outbound request. URLs are checked at creation,
  // but this also covers rows written before the check existed.
  if (!isAllowedOutboundUrl(delivery.url)) {
    const attempts = delivery.attempts + 1;
    return prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        attempts,
        responseStatus: null,
        error: "Blocked: callback URL is not a public http(s) endpoint.",
        status: "failed",
        deliveredAt: null,
        nextAttemptAt: new Date(Date.now() + nextAttemptDelay(attempts)),
      },
    });
  }

  const secret = await ensureWebhookSecret(delivery.merchantId);
  const signature = signPayload(secret, delivery.payload);
  const attempts = delivery.attempts + 1;

  let responseStatus: number | null = null;
  let error: string | null = null;
  let ok = false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(delivery.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "IgnisPayments-Webhooks/1.0",
        "x-ignispayments-event": delivery.event,
        "x-ignispayments-delivery": delivery.id,
        "x-ignispayments-signature": `sha256=${signature}`,
      },
      body: delivery.payload,
      signal: controller.signal,
      cache: "no-store",
    });
    responseStatus = res.status;
    ok = res.status >= 200 && res.status < 300;
    if (!ok) error = `HTTP ${res.status}`;
  } catch (err) {
    const e = err as Error;
    error = e.name === "AbortError" ? "timeout" : e.message;
  } finally {
    clearTimeout(timer);
  }

  const exhausted = !ok && attempts >= delivery.maxAttempts;
  return prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      attempts,
      responseStatus,
      error,
      status: ok ? "success" : exhausted ? "failed" : "pending",
      deliveredAt: ok ? new Date() : null,
      nextAttemptAt: new Date(Date.now() + nextAttemptDelay(attempts)),
    },
  });
}

/** Send a synthetic test event to a merchant-chosen URL (dashboard button). */
export async function sendTestWebhook(merchantId: string, url: string): Promise<WebhookDelivery> {
  await ensureWebhookSecret(merchantId);
  const now = new Date().toISOString();
  const payload: WebhookPayload & { test: true } = {
    test: true,
    event: "payment.test",
    payment_id: "pay_test_00000000",
    order_id: "TEST-ORDER",
    status: "finished",
    amount: "1.00000000",
    amount_received: "1.00000000",
    currency: "USDT",
    currency_id: "USDT.TRC20",
    network: "TRC20",
    address: "TTestAddress000000000000000000000000",
    txid: "test-txid",
    confirmations: 19,
    created_at: now,
    updated_at: now,
    provider: null,
    payin_currency: null,
    payin_currency_id: null,
    payin_network: null,
    payin_address: null,
    payin_amount: null,
    payin_extra_id: null,
    expected_usdt: null,
  };
  const delivery = await prisma.webhookDelivery.create({
    data: {
      merchantId,
      paymentId: null,
      event: "payment.test",
      url,
      payload: JSON.stringify(payload),
      nextAttemptAt: new Date(),
    },
  });
  return attemptDelivery(delivery.id);
}

export async function listDeliveries(merchantId: string, take = 50) {
  return prisma.webhookDelivery.findMany({
    where: { merchantId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/** Run `fn` over `items` with at most `limit` in flight, preserving order. */
async function mapConcurrent<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Attempt a set of deliveries with bounded concurrency, so one slow endpoint
 * cannot serialise the whole batch (25 hooks × 10s would be 250s otherwise).
 */
export async function attemptDeliveriesBatch(
  ids: string[],
  concurrency = 5,
): Promise<{ attempted: number; succeeded: number; failed: number }> {
  let succeeded = 0;
  let failed = 0;
  await mapConcurrent(ids, concurrency, async (id) => {
    try {
      const result = await attemptDelivery(id);
      if (result.status === "success") succeeded++;
      else if (result.status === "failed") failed++;
    } catch (err) {
      console.error(`[webhook] delivery ${id} failed:`, (err as Error).message);
    }
  });
  return { attempted: ids.length, succeeded, failed };
}

/** Retry every pending delivery whose backoff has elapsed. Called from the tick. */
export async function processDueDeliveries(
  limit = 50,
  concurrency = 5,
): Promise<{
  attempted: number;
  succeeded: number;
  failed: number;
}> {
  const due = await prisma.webhookDelivery.findMany({
    where: { status: "pending", nextAttemptAt: { lte: new Date() } },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
    select: { id: true },
  });

  return attemptDeliveriesBatch(
    due.map((row) => row.id),
    concurrency,
  );
}
