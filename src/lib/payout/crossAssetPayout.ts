// Cross-asset withdrawal orchestration (ChangeNOW).
//
// Pure orchestration over injected ports so every branch is testable offline:
//   * load/update the persisted withdrawal
//   * compute the net USDT payout after the gateway commission
//   * quote + create the Cross-chain order
//   * send the USDT deposit from the hot wallet (separate port)
//   * reconcile an existing order without ever creating/sending a second time
//
// Safety:
//   * An existing `providerRef` is only reconciled — never re-created.
//   * `depositTxid` without `providerRef` is inconsistent -> refuse to send.
//   * A deposit failure parks the row as `processing` for operator review; it is
//     never auto-retried, because a lost response could otherwise double-send.
//   * USDT-BEP20 withdrawals are rejected here; they use the direct BEP20 path.

import type {
  ChangeNowPayoutClient,
  PayoutAssetRef,
  PayoutError,
} from "./multiAssetPayout";

export interface CrossAssetWithdrawal {
  id: string;
  merchantId: string;
  /** Gross USDT requested (before the gateway commission). */
  amount: string;
  /** Recipient address on the target asset's network. */
  address: string;
  currencyId: string;
  network: string;
  provider?: string | null;
  providerRef?: string | null;
  payinAddress?: string | null;
  payinAmount?: string | null;
  quotedAmount?: string | null;
  depositTxid?: string | null;
  /** Final payout transaction hash on the target chain. */
  txid?: string | null;
  status: string;
  note?: string | null;
  processedAt?: Date | null;
}

export interface CrossAssetPayoutDeps {
  client: Pick<ChangeNowPayoutClient, "quote" | "createOrder" | "status">;
  load(id: string): Promise<CrossAssetWithdrawal | null>;
  /** Persist a partial update. The caller must scope it to the same row. */
  update(id: string, patch: Record<string, unknown>): Promise<void>;
  /** Net USDT after the gateway commission; throws if the balance is short. */
  netAmount(w: CrossAssetWithdrawal): Promise<string>;
  /** Broadcast the USDT funding transfer. Returns its on-chain hash. */
  sendDeposit(payinAddress: string, amountUsdt: string): Promise<string>;
  /** BEP20 address used for refunds if the exchange fails. */
  hotWalletAddress(): string;
  now?(): Date;
}

export type CrossAssetPayoutResult =
  | { state: "paid"; txHash: string; amount: string }
  | { state: "processing"; providerRef: string; expectedAmount?: string }
  | { state: "failed"; reason: string }
  | { state: "skipped"; reason: string };

function targetOf(w: CrossAssetWithdrawal): PayoutAssetRef {
  const [ticker, ...rest] = w.currencyId.split(".");
  const network = (w.network || rest.join(".") || ticker).trim().toLowerCase();
  return { currency: (ticker || "").trim().toLowerCase(), network };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** True when this row is a cross-asset payout (not direct USDT-BEP20). */
export function isCrossAsset(w: Pick<CrossAssetWithdrawal, "currencyId">): boolean {
  return w.currencyId.trim().toUpperCase() !== "USDT.BEP20";
}

export async function payCrossAssetWithdrawal(
  id: string,
  deps: CrossAssetPayoutDeps,
): Promise<CrossAssetPayoutResult> {
  const w = await deps.load(id);
  if (!w) return { state: "failed", reason: "Withdrawal not found." };

  if (!isCrossAsset(w)) {
    return { state: "skipped", reason: "USDT-BEP20 withdrawals use the direct path." };
  }
  if (w.status === "paid") {
    return { state: "paid", txHash: w.txid ?? w.depositTxid ?? "", amount: w.quotedAmount ?? "" };
  }
  if (w.status === "rejected" || w.status === "failed") {
    return { state: "failed", reason: `Withdrawal is already ${w.status}.` };
  }

  // Reconcile first. This is the only safe action once an order exists.
  if (w.providerRef) {
    let st;
    try {
      st = await deps.client.status(w.providerRef);
    } catch (err) {
      return { state: "processing", providerRef: w.providerRef, expectedAmount: w.quotedAmount ?? undefined };
    }
    if (st.status === "finished") {
      const txHash = st.txHash ?? "";
      await deps.update(w.id, {
        status: "paid",
        txid: txHash || null,
        processedAt: deps.now?.() ?? new Date(),
        note: `Cross-chain ${w.providerRef} finished; paid ${st.toAmount ?? w.quotedAmount ?? ""} ${
          w.currencyId
        }.`,
      });
      return { state: "paid", txHash, amount: st.toAmount ?? w.quotedAmount ?? "" };
    }
    if (st.status === "failed" || st.status === "refunded" || st.status === "expired") {
      await deps.update(w.id, {
        status: "failed",
        processedAt: deps.now?.() ?? new Date(),
        note: `Cross-chain ${w.providerRef} ${st.status}; no payout.`,
      });
      return { state: "failed", reason: `Cross-chain order ${st.status}.` };
    }
    return {
      state: "processing",
      providerRef: w.providerRef,
      expectedAmount: w.quotedAmount ?? undefined,
    };
  }

  // A deposit without an order is ambiguous: never send again.
  if (w.depositTxid) {
    return {
      state: "processing",
      providerRef: "",
      expectedAmount: w.quotedAmount ?? undefined,
    };
  }

  // No order yet. Compute the actual payout and create it.
  let net: string;
  try {
    net = await deps.netAmount(w);
  } catch (err) {
    await deps.update(w.id, {
      status: "failed",
      processedAt: deps.now?.() ?? new Date(),
      note: `Payout balance check failed: ${message(err)}`,
    });
    return { state: "failed", reason: message(err) };
  }

  const target = targetOf(w);
  let quote;
  try {
    quote = await deps.client.quote({ target, fromAmount: net });
  } catch (err) {
    const reason = message(err);
    const code = (err as Partial<PayoutError>).code;
    await deps.update(w.id, {
      status: "failed",
      processedAt: deps.now?.() ?? new Date(),
      note: `Cross-chain quote failed${code ? ` (${code})` : ""}: ${reason}`,
    });
    return { state: "failed", reason };
  }

  let order;
  try {
    order = await deps.client.createOrder({
      target,
      fromAmount: net,
      recipientAddress: w.address,
      refundAddress: deps.hotWalletAddress(),
    });
  } catch (err) {
    const reason = message(err);
    await deps.update(w.id, {
      status: "failed",
      processedAt: deps.now?.() ?? new Date(),
      note: `Cross-chain order creation failed: ${reason}`,
    });
    return { state: "failed", reason };
  }

  // Persist before moving any money. If the process dies after this write and
  // before the transfer, the row is `sending` with no depositTxid: the operator
  // can inspect the order, and no retry will blindly send again.
  await deps.update(w.id, {
    provider: "changenow",
    providerRef: order.id,
    payinAddress: order.payinAddress,
    payinAmount: order.fromAmount,
    quotedAmount: order.toAmount ?? quote.toAmount,
    quoteExpiresAt: quote.validUntil ? new Date(quote.validUntil) : null,
    status: "sending",
    note: `Cross-chain ${order.id}: send exactly ${order.fromAmount} USDT to ${order.payinAddress}.`,
  });

  let depositTxid: string;
  try {
    depositTxid = await deps.sendDeposit(order.payinAddress, order.fromAmount);
  } catch (err) {
    // The transfer may or may not have reached the chain. Never auto-retry.
    await deps.update(w.id, {
      status: "processing",
      note: `Cross-chain ${order.id} created; USDT deposit was not confirmed: ${message(
        err,
      )}. Operator review required.`,
    });
    return { state: "processing", providerRef: order.id, expectedAmount: quote.toAmount };
  }

  await deps.update(w.id, {
    depositTxid,
    status: "processing",
    note: `Cross-chain ${order.id} funded with ${order.fromAmount} USDT (tx ${depositTxid}); waiting for ${
      order.toAmount ?? quote.toAmount
    } ${w.currencyId}.`,
  });

  return {
    state: "processing",
    providerRef: order.id,
    expectedAmount: order.toAmount ?? quote.toAmount,
  };
}
