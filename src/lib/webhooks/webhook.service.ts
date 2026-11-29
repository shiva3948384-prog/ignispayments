// =============================================================================
// PROPOSED — HMAC-SHA512 signed webhooks (Part 1B). NOT wired into the live app.
// =============================================================================
//
// One dispatcher, two payload families — Pay-Ins and Mass Payouts — both
// carrying the *complete itemised fee receipt*, so a merchant can reconcile
// every rupee without asking us for a "final settled amount".
//
// Compatibility: the transport is NOWPayments-IPN shaped. Each delivery is a
// POST with a JSON body and an `x-nowpayments-sig` header equal to
// HMAC-SHA512 over the key-sorted JSON. We *also* send `x-ignis-signature`, the
// HMAC-SHA512 over the exact raw bytes, which is simpler and safer to verify.
//
// Crypto: Web Crypto only (`globalThis.crypto.subtle`), so the same code runs in
// Node (payout worker) and on the edge Worker. No `node:crypto` import.
//
// Everything (HTTP, logging, clock, ids) is injected, so the whole unit is
// hermetic in tests — no network, no Redis, no timers.

import type { FeeBreakdownDTO } from "../fee/feeEngine";
import type { BatchStatus, PayoutEstimate } from "../payouts/types";

/* ================================ types ================================= */

export type WebhookEventType =
  | "payment.confirmed"
  | "payment.failed"
  | "payout.batch.completed"
  | "payout.batch.partially_completed"
  | "payout.batch.failed"
  | "payout.item.completed"
  | "payout.item.failed";

export interface WebhookEnvelope<T = unknown> {
  /** Unique per delivery (receiver should de-duplicate on this). */
  id: string;
  event: WebhookEventType;
  /** Unix seconds. */
  created: number;
  livemode: boolean;
  data: T;
}

/** Pay-in (a customer paying the merchant) with its full receipt. */
export interface PayInWebhookData {
  paymentId: string;
  merchantId: string;
  orderId?: string;
  status: "confirmed" | "failed";
  payAddress: string;
  payCurrency: string;
  network: string;
  amountReceived: string;
  amountUsdCents: string;
  txHash?: string;
  confirmations: number;
  /** The exact, itemised fee breakdown that produced the settlement. */
  feeReceipt: FeeBreakdownDTO;
}

export interface PayoutWebhookItem {
  index: number;
  address: string;
  currency: string;
  network: string;
  amount: string;
  status: string;
  txHash?: string;
  providerRef?: string;
  error?: string;
}

/** A payout batch update with its full receipt. */
export interface PayoutWebhookData {
  batchId: string;
  merchantId: string;
  status: BatchStatus;
  recipientCount: number;
  completedCount: number;
  failedCount: number;
  totalRequiredUsdCents: string;
  feeReceipt: PayoutEstimate;
  items: PayoutWebhookItem[];
}

export interface WebhookSubscription {
  id: string;
  merchantId: string;
  url: string;
  secret: string;
  events: WebhookEventType[];
  active: boolean;
}

export interface WebhookDeliveryLog {
  deliveryId: string;
  subscriptionId: string;
  merchantId: string;
  event: WebhookEventType;
  url: string;
  attempt: number;
  status: number | null;
  ok: boolean;
  durationMs: number;
  error?: string;
  createdAt: string;
}

export interface WebhookHttpPort {
  post(
    url: string,
    init: { headers: Record<string, string>; body: string },
  ): Promise<{ status: number }>;
}

export interface WebhookLogStore {
  record(entry: WebhookDeliveryLog): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface IdFactory {
  delivery(): string;
}

export interface DeliveryResult {
  subscriptionId: string;
  ok: boolean;
  status: number | null;
  attempt: number;
  /** Present when the delivery failed in a retryable way. */
  retryAfterMs?: number;
  error?: string;
}

/* ============================== constants =============================== */

export const SIGNATURE_HEADER = "x-ignis-signature";
export const NOWPAYMENTS_SIGNATURE_HEADER = "x-nowpayments-sig";
export const EVENT_HEADER = "x-ignis-event";
export const DELIVERY_HEADER = "x-ignis-delivery";

const DEFAULT_MAX_ATTEMPTS = 6;
const DEFAULT_MAX_BACKOFF_MS = 5 * 60 * 1000;

/* ================================ crypto ================================ */

const textEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c || !c.subtle) {
    throw new Error("Web Crypto (globalThis.crypto.subtle) is unavailable in this runtime");
  }
  return c.subtle;
}

/** HMAC-SHA512 of `message` under `secret`, lowercase hex. */
export async function hmacSha512Hex(secret: string, message: string): Promise<string> {
  const key = await subtle().importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const sig = await subtle().sign("HMAC", key, textEncoder.encode(message));
  return toHex(new Uint8Array(sig));
}

/**
 * Deterministic JSON with object keys sorted at every level (arrays keep their
 * order). This is the canonical form NOWPayments signs over, so a receiver can
 * re-derive the signature from a decoded body.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** NOWPayments-compatible signature: HMAC-SHA512 over the key-sorted JSON. */
export async function signCanonical(secret: string, body: unknown): Promise<string> {
  return hmacSha512Hex(secret, canonicalJson(body));
}

/** Raw signature: HMAC-SHA512 over the exact bytes that are transmitted. */
export async function signRaw(secret: string, rawBody: string): Promise<string> {
  return hmacSha512Hex(secret, rawBody);
}

/** Constant-time comparison of two hex digests (length-leaking, as usual). */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verify an incoming webhook the NOWPayments way: parse the raw body, re-sort
 * its keys, re-sign, and compare in constant time.
 */
export async function verifyCanonical(
  secret: string,
  rawBody: string,
  signature: string,
): Promise<boolean> {
  if (!signature) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return false;
  }
  const expected = await signCanonical(secret, parsed);
  return timingSafeEqualHex(expected, signature.toLowerCase());
}

/** Verify an incoming webhook against the exact raw bytes. */
export async function verifyRaw(
  secret: string,
  rawBody: string,
  signature: string,
): Promise<boolean> {
  if (!signature) return false;
  const expected = await signRaw(secret, rawBody);
  return timingSafeEqualHex(expected, signature.toLowerCase());
}

/* ============================ envelope builders ========================= */

export function buildPayInEnvelope(args: {
  id: string;
  now: Date;
  livemode: boolean;
  data: PayInWebhookData;
}): WebhookEnvelope<PayInWebhookData> {
  const event: WebhookEventType =
    args.data.status === "confirmed" ? "payment.confirmed" : "payment.failed";
  return {
    id: args.id,
    event,
    created: Math.floor(args.now.getTime() / 1000),
    livemode: args.livemode,
    data: args.data,
  };
}

export function buildPayoutEnvelope(args: {
  id: string;
  now: Date;
  livemode: boolean;
  data: PayoutWebhookData;
}): WebhookEnvelope<PayoutWebhookData> {
  const event: WebhookEventType =
    args.data.status === "completed"
      ? "payout.batch.completed"
      : args.data.status === "partially_completed"
        ? "payout.batch.partially_completed"
        : "payout.batch.failed";
  return {
    id: args.id,
    event,
    created: Math.floor(args.now.getTime() / 1000),
    livemode: args.livemode,
    data: args.data,
  };
}

/** Whether an HTTP status should be retried with backoff. */
export function isRetryableStatus(status: number): boolean {
  if (status === 408 || status === 429) return true;
  return status >= 500 && status <= 599;
}

/* ============================== dispatcher ============================== */

export interface WebhookServiceDeps {
  http: WebhookHttpPort;
  log: WebhookLogStore;
  clock: Clock;
  ids: IdFactory;
  maxAttempts?: number;
  /** Exponential backoff, capped. */
  backoffMs?: (attempt: number) => number;
  maxBackoffMs?: number;
}

export function defaultBackoffMs(attempt: number): number {
  const base = 1000 * 2 ** Math.max(0, attempt - 1);
  return Math.min(base, DEFAULT_MAX_BACKOFF_MS);
}

export class WebhookService {
  constructor(private readonly deps: WebhookServiceDeps) {}

  private get maxAttempts(): number {
    return this.deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  }

  private backoff(attempt: number): number {
    const fn = this.deps.backoffMs ?? defaultBackoffMs;
    const cap = this.deps.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    return Math.min(fn(attempt), cap);
  }

  /**
   * Deliver an envelope to one subscription. Signs the exact body (raw) and the
   * canonical form (NOWPayments-compatible), posts, and logs the attempt.
   * Returns whether the caller should retry (and after how long).
   */
  async deliver(
    sub: WebhookSubscription,
    envelope: WebhookEnvelope,
    attempt = 1,
  ): Promise<DeliveryResult> {
    const deliveryId = envelope.id;
    const startedAt = this.deps.clock.now();
    let status: number | null = null;
    let ok = false;
    let error: string | undefined;

    try {
      const body = JSON.stringify(envelope);
      const [rawSig, canonicalSig] = await Promise.all([
        signRaw(sub.secret, body),
        signCanonical(sub.secret, envelope),
      ]);
      const res = await this.deps.http.post(sub.url, {
        headers: {
          "content-type": "application/json; charset=utf-8",
          [SIGNATURE_HEADER]: rawSig,
          [NOWPAYMENTS_SIGNATURE_HEADER]: canonicalSig,
          [EVENT_HEADER]: envelope.event,
          [DELIVERY_HEADER]: deliveryId,
        },
        body,
      });
      status = res.status;
      ok = res.status >= 200 && res.status < 300;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }

    const finishedAt = this.deps.clock.now();
    await this.deps.log
      .record({
        deliveryId,
        subscriptionId: sub.id,
        merchantId: sub.merchantId,
        event: envelope.event,
        url: sub.url,
        attempt,
        status,
        ok,
        durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
        error,
        createdAt: startedAt.toISOString(),
      })
      .catch(() => undefined);

    if (ok) return { subscriptionId: sub.id, ok: true, status, attempt };

    const retryable = status === null ? true : isRetryableStatus(status);
    if (!retryable || attempt >= this.maxAttempts) {
      return { subscriptionId: sub.id, ok: false, status, attempt, error };
    }
    return {
      subscriptionId: sub.id,
      ok: false,
      status,
      attempt,
      retryAfterMs: this.backoff(attempt),
      error,
    };
  }

  /** Fan out one envelope to every matching, active subscription. */
  async dispatch(
    subscriptions: WebhookSubscription[],
    envelope: WebhookEnvelope,
  ): Promise<DeliveryResult[]> {
    const targets = subscriptions.filter(
      (s) => s.active && s.events.includes(envelope.event),
    );
    const results: DeliveryResult[] = [];
    for (const sub of targets) {
      results.push(await this.deliver(sub, envelope));
    }
    return results;
  }

  /** Verify an inbound webhook (NOWPayments `x-nowpayments-sig`, canonical). */
  verifyIncoming(rawBody: string, secret: string, signature: string): Promise<boolean> {
    return verifyCanonical(secret, rawBody, signature);
  }
}

/* ============================ payout webhook ============================ */

/** Build the payout-batch webhook payload from a batch record. */
export function buildPayoutWebhookData(batch: {
  id: string;
  merchantId: string;
  status: BatchStatus;
  recipientCount: number;
  receipt: PayoutEstimate;
  items: Array<{
    index: number;
    address: string;
    currency: string;
    network: string;
    amount: string;
    status: string;
    txHash?: string;
    providerRef?: string;
    error?: string;
  }>;
}): PayoutWebhookData {
  const completedCount = batch.items.filter((i) => i.status === "completed").length;
  const failedCount = batch.items.filter((i) => i.status === "failed").length;
  return {
    batchId: batch.id,
    merchantId: batch.merchantId,
    status: batch.status,
    recipientCount: batch.recipientCount,
    completedCount,
    failedCount,
    totalRequiredUsdCents: batch.receipt.totalRequiredUsdCents.toString(),
    feeReceipt: batch.receipt,
    items: batch.items.map((i) => ({
      index: i.index,
      address: i.address,
      currency: i.currency,
      network: i.network,
      amount: i.amount,
      status: i.status,
      txHash: i.txHash,
      providerRef: i.providerRef,
      error: i.error,
    })),
  };
}
