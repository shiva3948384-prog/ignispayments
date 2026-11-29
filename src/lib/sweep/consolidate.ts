// Consolidate confirmed USDT-BEP20 deposits to the operator's payout address.
//
// A unique deposit address only ever receives USDT — never BNB — so moving the
// USDT out needs gas first. This module runs a tiny "gas station":
//
//   1. read the deposit address's BNB balance;
//   2. if it is short, send just enough BNB from the reserved gas wallet;
//   3. on a later pass (the funding tx needs a block), sign and broadcast the
//      USDT transfer to the operator's address.
//
// Steps 2 and 3 are deliberately split across passes: a node may reject the
// USDT transfer if the funding transaction has not been mined yet. The caller
// re-runs this on demand (checkout/dashboard) and from the 5-minute cron, so it
// completes within ~1 block once gas is available.
//
// Nothing here runs 24/7; it is "catch-up" work triggered by a viewer or cron.

import type { Payment } from "@prisma/client";

import { evmRpcUrls } from "@/lib/chains";
import { findCurrency, type Currency } from "@/lib/currencies";
import { prisma } from "@/lib/db";
import { rpcCall } from "@/lib/rpc";
import {
  GAS_DERIVATION_INDEX,
  SETTLEMENT_CURRENCY_ID,
} from "@/lib/settlement";
import { getSettlementDestination } from "@/lib/payout";
import { formatUnits } from "@/lib/units";
import { deriveKey } from "@/lib/wallet";
import { broadcastEvm, planEvmSweep, signLegacyTx } from "./evm";

const NETWORK = "BEP20";
const CHAIN_ID = 56n;
const TOKEN_GAS_LIMIT = 65_000n;
const NATIVE_GAS_LIMIT = 21_000n;

/** Minimum time between two gas top-ups for the same deposit address. */
const GAS_RETRY_MS = 120_000;

/**
 * Auto-sweep only moves deposits worth at least this much (USD), so gas is not
 * spent chasing dust. The operator can force a smaller amount from the admin
 * console (`force: true`).
 */
export const MIN_SWEEP_USD = 1;

function rpc<T>(method: string, params: unknown[]): Promise<T> {
  return rpcCall<T>(evmRpcUrls(NETWORK), method, params);
}

async function nativeBalance(address: string): Promise<bigint> {
  const hex = await rpc<string>("eth_getBalance", [address, "latest"]);
  return hex ? BigInt(hex) : 0n;
}

function gasKey() {
  const currency = findCurrency(SETTLEMENT_CURRENCY_ID);
  if (!currency) throw new Error("USDT.BEP20 currency is not configured");
  return deriveKey(currency, GAS_DERIVATION_INDEX);
}

export type GasInfo = {
  gasAddress: string | null;
  gasBnb: string;
  adminAddress: string | null;
  adminBnb: string;
  error?: string;
};

/** Addresses + live BNB balances shown in the admin console. */
export async function getGasInfo(): Promise<GasInfo> {
  try {
    const key = gasKey();
    const admin = await getSettlementDestination();
    const [gasWei, adminWei] = await Promise.all([
      nativeBalance(key.address),
      admin ? nativeBalance(admin) : Promise.resolve(0n),
    ]);
    return {
      gasAddress: key.address,
      gasBnb: formatUnits(gasWei, 18),
      adminAddress: admin,
      adminBnb: formatUnits(adminWei, 18),
    };
  } catch (err) {
    return {
      gasAddress: null,
      gasBnb: "0",
      adminAddress: await getSettlementDestination().catch(() => null),
      adminBnb: "0",
      error: (err as Error).message,
    };
  }
}

async function sendGas(to: string, valueWei: bigint): Promise<string> {
  const key = gasKey();
  const gasPrice = BigInt(await rpc<string>("eth_gasPrice", []));
  const nonce = BigInt(
    await rpc<string>("eth_getTransactionCount", [key.address, "pending"]),
  );
  const raw = signLegacyTx(
    {
      chainId: CHAIN_ID,
      nonce,
      gasPrice,
      gasLimit: NATIVE_GAS_LIMIT,
      to,
      value: valueWei,
      data: new Uint8Array(0),
    },
    key.privateKey,
  );
  return broadcastEvm(NETWORK, raw);
}

async function recordSweep(args: {
  payment: Payment;
  to: string;
  status: string;
  error?: string | null;
  txid?: string | null;
  amount?: string;
  feeAmount?: string | null;
}) {
  return prisma.sweep.create({
    data: {
      merchantId: args.payment.merchantId,
      paymentId: args.payment.id,
      currencyId: SETTLEMENT_CURRENCY_ID,
      chainKey: `evm:${NETWORK}`,
      fromAddress: args.payment.address,
      toAddress: args.to,
      amount: args.amount ?? "0",
      feeAmount: args.feeAmount ?? null,
      status: args.status,
      txid: args.txid ?? null,
      error: args.error ?? null,
    },
  });
}

/** Record a terminal-ish state without spamming one row per cron tick. */
async function recordOnce(
  payment: Payment,
  to: string,
  status: string,
  error: string | null,
  txid: string | null,
  extra?: { amount?: string; feeAmount?: string | null },
) {
  const existing = await prisma.sweep.findFirst({
    where: { paymentId: payment.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true },
  });
  if (existing && existing.status === status && status !== "sent") {
    await prisma.sweep
      .update({
        where: { id: existing.id },
        data: { error: error ?? null, txid: txid ?? null },
      })
      .catch(() => undefined);
    return;
  }
  await recordSweep({ payment, to, status, error, txid, ...extra });
}

export type ConsolidateResult =
  | { state: "skipped"; reason: string }
  | { state: "gas"; txid: string }
  | { state: "sent"; txid: string }
  | { state: "already" };

// ---------------------------------------------------------------------------
// cross-isolate lock
// ---------------------------------------------------------------------------
//
// The cron worker and an on-demand checkout/dashboard check run in separate
// isolates and can race on the same payment. A short DB claim (the only thing
// they share) makes exactly one of them the broadcaster. The claim is released
// once the pass ends, so a later pass can finish a two-step (gas -> transfer)
// consolidation; a claim older than CLAIM_TTL_MS is assumed dead and stealable.

const CLAIM_TTL_MS = 5 * 60_000;

async function claimSettlement(paymentId: string): Promise<boolean> {
  const now = new Date();
  const fresh = await prisma.payment.updateMany({
    where: { id: paymentId, settledAt: null, settleClaimAt: null },
    data: { settleClaimAt: now },
  });
  if (fresh.count > 0) return true;

  const stolen = await prisma.payment.updateMany({
    where: {
      id: paymentId,
      settledAt: null,
      settleClaimAt: { lt: new Date(Date.now() - CLAIM_TTL_MS) },
    },
    data: { settleClaimAt: now },
  });
  return stolen.count > 0;
}

async function releaseSettlement(paymentId: string): Promise<void> {
  try {
    await prisma.payment.updateMany({
      where: { id: paymentId, settledAt: null },
      data: { settleClaimAt: null },
    });
  } catch {
    /* best-effort: a stale claim self-expires after CLAIM_TTL_MS anyway */
  }
}

/**
 * Try to move one finished payment's deposit to the operator address. Safe to
 * call repeatedly: it never double-broadcasts a USDT transfer, and only one gas
 * top-up is allowed per `GAS_RETRY_MS`.
 */
export async function consolidatePayment(
  payment: Payment,
  opts?: { force?: boolean },
): Promise<ConsolidateResult> {
  if (payment.currencyId !== SETTLEMENT_CURRENCY_ID) {
    return { state: "skipped", reason: "not a USDT.BEP20 payment" };
  }
  if (payment.settledAt) return { state: "already" };
  if (payment.status !== "finished") {
    return { state: "skipped", reason: "payment is not finished" };
  }
  // Respect the auto-sweep minimum unless the operator forced this sweep.
  const usd = Number(payment.baseAmount);
  if (!opts?.force && (!Number.isFinite(usd) || usd < MIN_SWEEP_USD)) {
    return { state: "skipped", reason: `below the $${MIN_SWEEP_USD} sweep minimum` };
  }

  const admin = await getSettlementDestination();
  if (!admin) {
    return { state: "skipped", reason: "Admin payout address not set." };
  }

  const currency = findCurrency(SETTLEMENT_CURRENCY_ID);
  if (!currency?.contract) {
    return { state: "skipped", reason: "USDT.BEP20 contract missing" };
  }

  // One broadcaster at a time, across cron ticks and on-demand checks.
  if (!(await claimSettlement(payment.id))) {
    return { state: "skipped", reason: "consolidation already in progress" };
  }
  try {
    return await consolidateClaimed(payment, admin, currency);
  } finally {
    await releaseSettlement(payment.id);
  }
}

async function consolidateClaimed(
  payment: Payment,
  admin: string,
  currency: Currency,
): Promise<ConsolidateResult> {
  // Already broadcast? Just backfill the settlement marker.
  const done = await prisma.sweep.findFirst({
    where: { paymentId: payment.id, status: { in: ["sent", "confirmed"] } },
    select: { id: true, txid: true },
  });
  if (done) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        settledAt: new Date(),
        sweepTxid: done.txid ?? null,
        payoutAddress: admin,
      },
    });
    return { state: "already" };
  }

  const gasPrice = BigInt(await rpc<string>("eth_gasPrice", []));
  const needWei = TOKEN_GAS_LIMIT * gasPrice;
  const have = await nativeBalance(payment.address);

  if (have < needWei) {
    // Don't fire a second top-up while the first is still confirming.
    const priorGas = await prisma.sweep.findFirst({
      where: { paymentId: payment.id, status: "gas" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (priorGas && Date.now() - priorGas.createdAt.getTime() < GAS_RETRY_MS) {
      return { state: "gas", txid: "" };
    }

    const key = gasKey();
    const gasHave = await nativeBalance(key.address);
    // Fund the shortfall plus one native-tx worth of headroom.
    const topUp = needWei - have + NATIVE_GAS_LIMIT * gasPrice;
    // The gas wallet also pays its own transaction fee.
    if (gasHave < topUp + NATIVE_GAS_LIMIT * gasPrice) {
      await recordOnce(
        payment,
        admin,
        "skipped",
        "Gas wallet needs BNB. Fund the gas address shown in the admin panel.",
        null,
      );
      return { state: "skipped", reason: "Gas wallet needs BNB." };
    }

    const txid = await sendGas(payment.address, topUp);
    await recordOnce(payment, admin, "gas", null, txid);
    return { state: "gas", txid };
  }

  // Enough gas: sign and broadcast the USDT transfer.
  const key = deriveKey(currency, payment.derivationIndex);
  if (key.address.toLowerCase() !== payment.address.toLowerCase()) {
    return { state: "skipped", reason: "Derived address mismatch." };
  }

  const plan = await planEvmSweep({
    networkCode: NETWORK,
    fromAddress: payment.address,
    fromPrivateKey: key.privateKey,
    toAddress: admin,
    kind: "token",
    contract: currency.contract,
  });
  const txid = await broadcastEvm(NETWORK, plan.raw);

  await recordOnce(payment, admin, "sent", null, txid, {
    amount: formatUnits(plan.movedAmount, currency.decimals),
    feeAmount: formatUnits(plan.feeWei, 18),
  });
  await prisma.payment.update({
    where: { id: payment.id },
    data: { settledAt: new Date(), sweepTxid: txid, payoutAddress: admin },
  });
  return { state: "sent", txid };
}

// ---------------------------------------------------------------------------
// scheduling (best-effort, never blocks the caller)
// ---------------------------------------------------------------------------

const inflight = new Set<string>();
const lastAttempt = new Map<string, number>();
const MIN_ATTEMPT_GAP_MS = 15_000;

/** Fire-and-forget consolidation, throttled per payment. */
export function scheduleConsolidation(payment: Payment): Promise<void> {
  if (payment.settledAt || payment.status !== "finished") return Promise.resolve();
  const now = Date.now();
  if ((lastAttempt.get(payment.id) ?? 0) + MIN_ATTEMPT_GAP_MS > now) {
    return Promise.resolve();
  }
  if (inflight.has(payment.id)) return Promise.resolve();

  lastAttempt.set(payment.id, now);
  inflight.add(payment.id);
  return consolidatePayment(payment)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => inflight.delete(payment.id));
}

export type ConsolidationTick = {
  attempted: number;
  sent: number;
  gas: number;
  skipped: number;
};

/** Process a few finished, unsettled invoices. Used by the 5-minute cron. */
export async function runConsolidationTick(limit = 3): Promise<ConsolidationTick> {
  const out: ConsolidationTick = { attempted: 0, sent: 0, gas: 0, skipped: 0 };

  let rows: Payment[];
  try {
    rows = await prisma.payment.findMany({
      where: {
        status: "finished",
        settledAt: null,
        currencyId: SETTLEMENT_CURRENCY_ID,
      },
      orderBy: { updatedAt: "asc" },
      take: limit,
    });
  } catch {
    return out;
  }

  for (const payment of rows) {
    out.attempted++;
    try {
      const result = await consolidatePayment(payment);
      if (result.state === "sent") out.sent++;
      else if (result.state === "gas") out.gas++;
      else out.skipped++;
    } catch {
      out.skipped++;
    }
  }
  return out;
}