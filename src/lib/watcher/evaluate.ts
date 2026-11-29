import type { Payment } from "@prisma/client";

import type { Currency } from "@/lib/currencies";
import { formatUnits, parseUnits } from "@/lib/units";
import type { BalanceReading } from "./types";

/**
 * Statuses that can still change and are therefore worth re-checking.
 *
 *  - waiting        no funds at the address yet
 *  - confirming     exact amount received, still collecting confirmations
 *  - partially_paid underpaid, invoice still open (buyer may send the rest)
 *  - overpaid       more than the exact amount arrived (merchant must be told)
 *  - underpaid      underpaid and the invoice window has closed
 *
 * Terminal statuses (`finished`, `expired`, `failed`, `cancelled`) are never
 * re-scanned.
 */
export const WATCHED_STATUSES = [
  "waiting",
  "confirming",
  "partially_paid",
  "overpaid",
  "underpaid",
] as const;

const WATCHED = new Set<string>(WATCHED_STATUSES);

export function isWatchedStatus(status: string): boolean {
  return WATCHED.has(status);
}

export type Evaluation = {
  status: string;
  confirmations: number;
  amountReceived: string;
  txid: string | null;
  detectedHeight: number | null;
  changed: boolean;
};

/**
 * Turn one on-chain reading into the payment's new state.
 *
 * Payments are matched on the EXACT amount:
 *   received == requested -> confirming / finished
 *   received >  requested -> overpaid  (merchant decides what to do)
 *   received <  requested -> partially_paid (open) or underpaid (window closed)
 *
 * Amounts are compared as integers in the currency's base units, so there is
 * no floating-point slop: 0.00000001 over or under is still a mismatch.
 */
export function evaluatePayment(args: {
  payment: Payment;
  currency: Currency;
  reading: BalanceReading;
  tipHeight: number | null;
  now?: number;
}): Evaluation {
  const { payment, currency, reading, tipHeight } = args;
  const now = args.now ?? Date.now();

  const requested = parseUnits(payment.amount, currency.decimals);
  const received = reading.balance;

  // Track where we first saw the funds so confirmations can be counted even on
  // chains that only expose a balance.
  let detectedHeight = payment.detectedHeight;
  if (received > 0n) {
    if (reading.txHeight != null) detectedHeight = reading.txHeight;
    else if (detectedHeight == null && tipHeight != null) detectedHeight = tipHeight;
  }

  const confirmations =
    received > 0n && tipHeight != null && detectedHeight != null
      ? Math.max(1, tipHeight - detectedHeight + 1)
      : 0;

  const expired = payment.expiresAt.getTime() <= now;

  // Tolerance lets a small shortfall still count as paid in full (the merchant
  // sets it in USD; it was snapshotted into the buyer's coin at creation).
  let tolerance = 0n;
  try {
    tolerance = parseUnits(payment.toleranceAmount ?? "0", currency.decimals);
  } catch {
    tolerance = 0n;
  }
  const acceptAt = tolerance >= requested ? 0n : requested - tolerance;

  let status: string;
  if (received === 0n) {
    status = expired ? "expired" : "waiting";
  } else if (received > requested) {
    status = "overpaid";
  } else if (received < acceptAt) {
    // Short of even the tolerance-adjusted amount: still open (or underpaid
    // once the invoice window has closed).
    status = expired ? "underpaid" : "partially_paid";
  } else {
    // Exact, or within tolerance -> accepted.
    status = confirmations >= currency.minConfirmations ? "finished" : "confirming";
  }

  const amountReceived = formatUnits(received, currency.decimals);
  const txid = reading.txid ?? payment.txid;
  const detected = detectedHeight ?? null;

  const changed =
    status !== payment.status ||
    confirmations !== payment.confirmations ||
    amountReceived !== payment.amountReceived ||
    txid !== payment.txid ||
    detected !== payment.detectedHeight;

  return {
    status,
    confirmations,
    amountReceived,
    txid: txid ?? null,
    detectedHeight: detected,
    changed,
  };
}