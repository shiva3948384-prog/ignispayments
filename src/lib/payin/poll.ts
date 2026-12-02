// Cross-chain pay-in status poller.
//
// The provider order is the source of truth: once it reports `finished`, the
// USDT has been sent to the settlement address, so the merchant can be
// credited. The row's `amount`/`amountReceived` stay in USDT (18 dp); the
// buyer's original asset is kept in `payin*` fields for display.

import type { Payment } from "@prisma/client";

import { prisma } from "@/lib/db";
import { parseUnits } from "@/lib/units";
import { onPaymentTransition } from "@/lib/watcher/events";
import { isWatchedStatus } from "@/lib/watcher/evaluate";
import { ChangeNowPayinClient, type PayinStatusResult } from "./crossChainPayin";
import { payinClient } from "./service";

const LIVE_CHECK_INTERVAL_MS = 15_000;

export type PayinSyncResult = {
  payment: Payment;
  changed: boolean;
  webhookId: string | null;
  /** Actual amount received in the buyer's asset, when the provider reports it. */
  payinReceived?: string;
};

export type PayinEvaluation = {
  status: string;
  amountReceived: string;
  txid: string | null;
  providerStatus: string;
  settledAt: Date | null;
  changed: boolean;
};

/**
 * Map a provider status to the payment state. Pure, so the accept/underpaid
 * rules are testable without a database.
 */
export function evaluatePayin(args: {
  payment: Pick<
    Payment,
    "status" | "amount" | "amountReceived" | "toleranceAmount" | "txid" | "settledAt"
  >;
  provider: PayinStatusResult;
  now?: Date;
}): PayinEvaluation {
  const now = args.now ?? new Date();
  const providerStatus = args.provider.status;
  const unchanged = (): PayinEvaluation => ({
    status: args.payment.status,
    amountReceived: args.payment.amountReceived,
    txid: args.payment.txid,
    providerStatus,
    settledAt: args.payment.settledAt,
    changed: false,
  });

  if (providerStatus === "finished") {
    const received = args.provider.toAmount ?? args.payment.amountReceived;
    const requested = parseUnits(args.payment.amount || "0", 18);
    const tolerance = parseUnits(args.payment.toleranceAmount || "0", 18);
    let receivedUnits = 0n;
    try {
      receivedUnits = parseUnits(received || "0", 18);
    } catch {
      receivedUnits = 0n;
    }
    const acceptAt = requested > tolerance ? requested - tolerance : 0n;
    const accepted = receivedUnits >= acceptAt && receivedUnits > 0n;
    const status = accepted ? "finished" : "underpaid";
    const txid = args.provider.txHash ?? args.payment.txid;
    const settledAt = accepted ? now : null;
    return {
      status,
      amountReceived: received,
      txid,
      providerStatus,
      settledAt,
      changed:
        status !== args.payment.status ||
        received !== args.payment.amountReceived ||
        txid !== args.payment.txid ||
        (accepted ? args.payment.settledAt == null : args.payment.settledAt != null),
    };
  }

  if (providerStatus === "failed" || providerStatus === "refunded") {
    return {
      status: "failed",
      amountReceived: args.payment.amountReceived,
      txid: args.payment.txid,
      providerStatus,
      settledAt: null,
      changed: args.payment.status !== "failed",
    };
  }

  if (providerStatus === "expired") {
    return {
      status: "expired",
      amountReceived: args.payment.amountReceived,
      txid: args.payment.txid,
      providerStatus,
      settledAt: null,
      changed: args.payment.status !== "expired",
    };
  }

  if (
    providerStatus === "confirming" ||
    providerStatus === "exchanging" ||
    providerStatus === "sending" ||
    providerStatus === "verifying"
  ) {
    const status = "confirming";
    return {
      status,
      amountReceived: args.payment.amountReceived,
      txid: args.payment.txid,
      providerStatus,
      settledAt: args.payment.settledAt,
      changed: args.payment.status !== status,
    };
  }

  // waiting / unknown: no state change, but keep the provider status for ops.
  return {
    ...unchanged(),
  };
}

/**
 * Poll one cross-chain payment. Safe to call from the checkout status endpoint
 * and from the cron: the `lastCheckedAt` compare-and-set keeps concurrent
 * callers from double-polling.
 */
export async function syncPayinPayment(
  payment: Payment,
  deps: {
    client?: Pick<ChangeNowPayinClient, "status">;
    now?: () => Date;
    force?: boolean;
  } = {},
): Promise<PayinSyncResult> {
  const unchanged: PayinSyncResult = { payment, changed: false, webhookId: null };
  if (payment.provider !== "changenow" || !payment.providerRef) return unchanged;
  if (!isWatchedStatus(payment.status)) return unchanged;

  const now = deps.now?.() ?? new Date();
  const last = payment.lastCheckedAt?.getTime() ?? 0;
  if (!deps.force && now.getTime() - last < LIVE_CHECK_INTERVAL_MS) return unchanged;

  try {
    const claimed = await prisma.payment.updateMany({
      where: { id: payment.id, lastCheckedAt: payment.lastCheckedAt ?? null },
      data: { lastCheckedAt: now },
    });
    if (claimed.count === 0) return unchanged;
  } catch {
    return unchanged;
  }

  let provider: PayinStatusResult;
  try {
    const client = deps.client ?? payinClient();
    provider = await client.status(payment.providerRef);
  } catch (err) {
    console.error(
      `[payin] ${payment.id} status failed: ${(err as Error).message}`,
    );
    return unchanged;
  }

  const evaluation = evaluatePayin({ payment, provider, now });
  if (!evaluation.changed) {
    // Persist the provider status even when the public status is unchanged.
    try {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          providerStatus: evaluation.providerStatus,
          providerToAmount: provider.toAmount ?? payment.providerToAmount,
        },
      });
    } catch {
      /* best-effort diagnostics only */
    }
    return { ...unchanged, payinReceived: provider.payinReceived };
  }

  let updated: Payment;
  try {
    updated = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: evaluation.status,
        amountReceived: evaluation.amountReceived,
        txid: evaluation.txid,
        confirmations: evaluation.status === "finished" ? 1 : payment.confirmations,
        providerStatus: evaluation.providerStatus,
        providerToAmount: provider.toAmount ?? payment.providerToAmount,
        settledAt: evaluation.settledAt,
        lastCheckedAt: now,
      },
    });
  } catch (err) {
    console.error(`[payin] ${payment.id} update failed: ${(err as Error).message}`);
    return unchanged;
  }

  let webhookId: string | null = null;
  if (updated.status !== payment.status) {
    webhookId = await onPaymentTransition({
      payment: updated,
      from: payment.status,
      to: updated.status,
    });
  }
  return { payment: updated, changed: true, webhookId, payinReceived: provider.payinReceived };
}

/** Poll a small batch of open cross-chain payments. */
export async function runPayinTick(
  limit = 5,
): Promise<{ checked: number; finished: number; errors: number }> {
  const out = { checked: 0, finished: 0, errors: 0 };
  let rows: Payment[];
  try {
    rows = await prisma.payment.findMany({
      where: { provider: "changenow", status: { in: ["waiting", "confirming"] } },
      orderBy: { createdAt: "asc" },
      take: limit,
    });
  } catch {
    return out;
  }

  for (const row of rows) {
    out.checked++;
    try {
      const res = await syncPayinPayment(row);
      if (res.payment.status === "finished") out.finished++;
    } catch {
      out.errors++;
    }
  }
  return out;
}
