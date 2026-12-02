// Instant withdrawals.
//
// The gateway is custodial: converted deposits land in a single hot wallet
// derived from the master seed (index 999_998, reserved so it can never be a
// deposit address). A merchant withdrawal is broadcast from that hot wallet to
// the merchant's payout address and recorded as a paid Withdrawal.
//
// Money split (see settlement.ts):
//   * the merchant receives their balance minus the gateway commission;
//   * the commission (5% by default) stays in the hot wallet as operator profit,
//     together with the gas + swap fees the buyer already paid.
//
// Two safety rules keep the operator solvent:
//   * nothing is paid unless the hot wallet actually holds enough USDT, and
//   * nothing is paid below the minimum (the on-chain fee would dominate).
//
// There are two ways a payout happens, both through this module:
//   * `payWithdrawalNow` — a merchant requests an instant withdrawal and it is
//     broadcast on the spot, returning the txid; and
//   * `runPayoutTick` — the cron auto-pays merchants that opted into auto-payout
//     (globally via AUTO_PAYOUT_ENABLED, per merchant via `autoWithdraw` + a
//     saved `payoutAddress`).

import { findCurrency } from "@/lib/currencies";
import { prisma } from "@/lib/db";
import { evmRpcUrls } from "@/lib/chains";
import { rpcCall } from "@/lib/rpc";
import {
  SETTLEMENT_CURRENCY_ID,
  getAdminPayoutAddress,
  getMerchantSettlement,
  getTotalMerchantLiability,
  isBep20Address,
  settlementDecimals,
  splitWithdrawal,
} from "@/lib/settlement";
import { formatUnits, parseUnits } from "@/lib/units";
import { deriveKey } from "@/lib/wallet";
import { broadcastEvm, planEvmTransfer } from "@/lib/sweep/evm";
import type { Prisma } from "@prisma/client";
import {
  ChangeNowPayoutClient,
  defaultPayoutHttp,
  multiAssetPayoutConfigFromEnv,
} from "./multiAssetPayout";
import { isCrossAsset, payCrossAssetWithdrawal } from "./crossAssetPayout";

const NETWORK = "BEP20";

/** Reserved HD index for the hot payout wallet (never a deposit address). */
export const PAYOUT_DERIVATION_INDEX = 999_998;

/** Minimum payout size in USD — below this the gas dominates. */
export const MIN_PAYOUT_USD = 1;

/** Keep at least this much USDT in the hot wallet beyond every merchant balance. */
const OPERATOR_RESERVE_USD = 0;

/** Never forward the operator's profit to the admin address below this (USD). */
const MIN_FORWARD_USD = 1;

/** Native gas the hot wallet must keep to pay for one USDT transfer. */
const PAYOUT_GAS_LIMIT = 65_000n;

function settlementCurrency() {
  const currency = findCurrency(SETTLEMENT_CURRENCY_ID);
  if (!currency?.contract) throw new Error("USDT.BEP20 is not configured");
  return currency;
}

export function getHotWalletKey() {
  return deriveKey(settlementCurrency(), PAYOUT_DERIVATION_INDEX);
}

export function getHotWalletAddress(): string {
  return getHotWalletKey().address;
}

/**
 * Where converted USDT-BEP20 should land.
 *
 * With auto-payout on, everything consolidates into the hot wallet so the
 * gateway can pay merchants from it. With it off, deposits go straight to the
 * operator's configured payout address (the original behaviour).
 */
export async function getSettlementDestination(): Promise<string | null> {
  if (process.env.AUTO_PAYOUT_ENABLED === "true") return getHotWalletAddress();
  return getAdminPayoutAddress();
}

function rpc<T>(method: string, params: unknown[]): Promise<T> {
  return rpcCall<T>(evmRpcUrls(NETWORK), method, params);
}

async function nativeBalance(address: string): Promise<bigint> {
  const hex = await rpc<string>("eth_getBalance", [address, "latest"]);
  return hex ? BigInt(hex) : 0n;
}

/** USDT-BEP20 balance of an address, in base units. */
export async function usdtBalanceOf(address: string): Promise<bigint> {
  const contract = settlementCurrency().contract;
  const data = `0x70a08231${address.replace(/^0x/, "").toLowerCase().padStart(64, "0")}`;
  const hex = await rpc<string>("eth_call", [{ to: contract, data }, "latest"]);
  return hex && hex !== "0x" ? BigInt(hex) : 0n;
}

export type HotWalletInfo = {
  address: string;
  usdt: string;
  bnb: string;
  error?: string;
};

/** Address + live balances of the hot wallet, for the admin console. */
export async function getHotWalletInfo(): Promise<HotWalletInfo> {
  try {
    const key = getHotWalletKey();
    const [usdtWei, bnbWei] = await Promise.all([
      usdtBalanceOf(key.address),
      nativeBalance(key.address),
    ]);
    return {
      address: key.address,
      usdt: formatUnits(usdtWei, 18),
      bnb: formatUnits(bnbWei, 18),
    };
  } catch (err) {
    return {
      address: getHotWalletAddress(),
      usdt: "0",
      bnb: "0",
      error: (err as Error).message,
    };
  }
}

/**
 * Sign + broadcast a USDT-BEP20 payout of `amountUsdt` (18 dp string) from the
 * hot wallet to `toAddress`. Returns the tx hash.
 */
export async function payUsdtFromHotWallet(
  toAddress: string,
  amountUsdt: string,
): Promise<string> {
  if (!isBep20Address(toAddress)) throw new Error("Invalid USDT-BEP20 payout address");
  const currency = settlementCurrency();
  const amounts = parseUnits(amountUsdt, currency.decimals);
  if (amounts <= 0n) throw new Error("Payout amount must be greater than zero");

  const key = getHotWalletKey();
  const [have, gasHave, gasPriceHex] = await Promise.all([
    usdtBalanceOf(key.address),
    nativeBalance(key.address),
    rpc<string>("eth_gasPrice", []),
  ]);
  if (have < amounts) {
    throw new Error(
      `Hot wallet holds ${formatUnits(have, currency.decimals)} USDT, needs ${amountUsdt}.`,
    );
  }
  const gasPrice = BigInt(gasPriceHex);
  if (gasHave < PAYOUT_GAS_LIMIT * gasPrice) {
    throw new Error("Hot wallet needs BNB for gas. Send a little BNB to the hot wallet.");
  }

  const plan = await planEvmTransfer({
    networkCode: NETWORK,
    fromAddress: key.address,
    fromPrivateKey: key.privateKey,
    toAddress,
    kind: "token",
    contract: currency.contract,
    amount: amounts,
  });
  return broadcastEvm(NETWORK, plan.raw);
}

export type PayoutTick = {
  paid: number;
  skipped: number;
  errors: number;
  /** Total USDT actually broadcast this tick. */
  paidUsd: string;
};

/**
 * Pay every auto-payout merchant whose balance clears the minimum, if the hot
 * wallet can cover it. Safe to run on a schedule; never throws.
 */
export async function runPayoutTick(limit = 5): Promise<PayoutTick> {
  const result: PayoutTick = { paid: 0, skipped: 0, errors: 0, paidUsd: "0" };
  if (process.env.AUTO_PAYOUT_ENABLED !== "true") return result;

  // Reconcile cross-asset orders first. Their USDT already left the hot wallet,
  // so a finished order must be marked paid and a failed one released.
  try {
    const inFlight = await prisma.withdrawal.findMany({
      where: {
        provider: "changenow",
        status: { in: ["sending", "processing"] },
        providerRef: { not: null },
      },
      orderBy: { createdAt: "asc" },
      take: limit,
      select: { id: true },
    });
    for (const row of inFlight) {
      const r = await payWithdrawalNow(row.id);
      if (r.paid) result.paid++;
      else result.skipped++;
    }
  } catch {
    result.errors++;
  }

  const decimals = settlementDecimals();
  const minUnits = parseUnits(String(MIN_PAYOUT_USD), decimals);

  let merchants;
  try {
    merchants = await prisma.merchant.findMany({
      where: { autoWithdraw: true, payoutAddress: { not: null } },
      select: { id: true, email: true, payoutAddress: true },
      take: limit,
    });
  } catch {
    return result;
  }
  if (merchants.length === 0) return result;

  // Read the hot wallet's spendable USDT and gas once, then keep a running
  // total, so we never create a payout we cannot actually broadcast.
  const hotAddress = getHotWalletKey().address;
  let spendable: bigint;
  try {
    const [usdtBal, gasBal, gasPriceHex] = await Promise.all([
      usdtBalanceOf(hotAddress),
      nativeBalance(hotAddress),
      rpc<string>("eth_gasPrice", []),
    ]);
    spendable = usdtBal;
    if (gasBal < PAYOUT_GAS_LIMIT * BigInt(gasPriceHex)) {
      // No gas in the hot wallet: nothing can be broadcast this tick.
      return result;
    }
  } catch {
    return result;
  }

  let paidUnitsTotal = 0n;
  for (const m of merchants) {
    const toAddress = (m.payoutAddress ?? "").trim();
    if (!isBep20Address(toAddress)) {
      result.skipped++;
      continue;
    }
    try {
      const settlement = await getMerchantSettlement(m.id);
      const availableUnits = parseUnits(settlement.available || "0", decimals);
      if (availableUnits < minUnits) {
        result.skipped++;
        continue;
      }

      // Don't stack requests: leave an existing pending one for the operator.
      const pending = await prisma.withdrawal.findFirst({
        where: { merchantId: m.id, status: "pending" },
        select: { id: true },
      });
      if (pending) {
        result.skipped++;
        continue;
      }

      const gross = formatUnits(availableUnits, decimals);
      const split = splitWithdrawal(gross, decimals, settlement.commissionBps);
      const netUnits = parseUnits(split.net, decimals);
      if (netUnits <= 0n) {
        result.skipped++;
        continue;
      }
      // Not enough float in the hot wallet yet: leave the balance for a later
      // tick rather than creating a payout we cannot broadcast.
      if (netUnits > spendable) {
        result.skipped++;
        continue;
      }

      const rate =
        settlement.commissionBps === 0
          ? "no gateway commission"
          : `${(settlement.commissionBps / 100).toFixed(
              settlement.commissionBps % 100 === 0 ? 0 : 2,
            )}% gateway commission ${split.fee} USDT`;
      const note = `Auto-payout · ${rate} · payout ${split.net} USDT`;

      const created = await prisma.withdrawal.create({
        data: {
          merchantId: m.id,
          amount: gross,
          address: toAddress,
          status: "pending",
          note,
        },
      });

      try {
        const txid = await payUsdtFromHotWallet(toAddress, split.net);
        await prisma.withdrawal.update({
          where: { id: created.id },
          data: { status: "paid", txid, processedAt: new Date() },
        });
        spendable -= netUnits;
        result.paid++;
        paidUnitsTotal += netUnits;
      } catch (err) {
        // Record the failure instead of leaving it pending: a rejected row
        // restores the merchant's balance so a later tick can try again.
        await prisma.withdrawal
          .update({
            where: { id: created.id },
            data: {
              status: "rejected",
              processedAt: new Date(),
              note: `${note} · payout failed: ${(err as Error).message}`,
            },
          })
          .catch(() => undefined);
        result.errors++;
      }
    } catch (err) {
      result.errors++;
      console.error(`[payout] ${m.email} failed:`, (err as Error).message);
    }
  }

  // Pay withdrawals still queued: an instant request the hot wallet could not
  // cover yet, or a leftover from an earlier tick. This runs for every merchant
  // (not just auto-payout ones) so a queued instant withdrawal is settled on the
  // next tick. `payWithdrawalNow` fails closed if the hot wallet is short, so
  // this can never overpay.
  let queued: { id: string }[] = [];
  try {
    queued = await prisma.withdrawal.findMany({
      where: { status: "pending" },
      orderBy: { createdAt: "asc" },
      take: limit,
      select: { id: true },
    });
  } catch {
    queued = [];
  }
  for (const w of queued) {
    const r = await payWithdrawalNow(w.id);
    if (!r.paid) {
      result.skipped++;
      continue;
    }
    result.paid++;
    // Best-effort: add the net just sent to this tick's running total.
    try {
      const row = await prisma.withdrawal.findUnique({
        where: { id: w.id },
        select: { amount: true, merchantId: true },
      });
      if (row) {
        const bps = (await getMerchantSettlement(row.merchantId)).commissionBps;
        paidUnitsTotal += parseUnits(
          splitWithdrawal(row.amount, decimals, bps).net,
          decimals,
        );
      }
    } catch {
      /* the running total is informational only */
    }
  }

  result.paidUsd = formatUnits(paidUnitsTotal, decimals);
  return result;
}

export type InstantPayout = {
  paid: boolean;
  /** Set when the payout was broadcast: the on-chain transaction hash. */
  txid?: string;
  /** Why the payout was not sent (the row stays `pending`). */
  reason?: string;
};

type WithdrawalForPayout = {
  id: string;
  merchantId: string;
  amount: string;
  address: string;
  currencyId: string;
  network: string;
  provider: string | null;
  providerRef: string | null;
  payinAddress: string | null;
  payinAmount: string | null;
  quotedAmount: string | null;
  depositTxid: string | null;
  status: string;
};

/**
 * Pay one specific pending withdrawal right now, from the hot wallet.
 *
 * USDT-BEP20 rows are broadcast directly. Rows for any other asset are routed
 * through ChangeNOW: the provider converts the net USDT and sends the chosen
 * asset to the merchant's address. Cross-asset execution is additionally gated
 * by `AUTO_PAYOUT_ENABLED`, so safe-mode deployments never move funds.
 *
 * Backs the merchant "Instant Withdrawals" flow. If the payout cannot be sent
 * (no float, no gas, provider error) the row stays committed and the operator
 * can reconcile it; nothing is retried blindly.
 */
export async function payWithdrawalNow(
  withdrawalId: string,
): Promise<InstantPayout> {
  let w: WithdrawalForPayout | null;
  try {
    w = await prisma.withdrawal.findUnique({
      where: { id: withdrawalId },
      select: {
        id: true,
        merchantId: true,
        amount: true,
        address: true,
        currencyId: true,
        network: true,
        provider: true,
        providerRef: true,
        payinAddress: true,
        payinAmount: true,
        quotedAmount: true,
        depositTxid: true,
        status: true,
      },
    });
  } catch {
    return { paid: false, reason: "Withdrawal lookup failed." };
  }
  if (!w) return { paid: false, reason: "Withdrawal not found." };

  if (isCrossAsset(w)) return payCrossAssetNow(w);

  if (w.status !== "pending") return { paid: false, reason: "Already settled." };
  if (!isBep20Address(w.address)) {
    return { paid: false, reason: "Payout address is invalid." };
  }

  const decimals = settlementDecimals();
  let bps: number;
  try {
    bps = (await getMerchantSettlement(w.merchantId)).commissionBps;
  } catch {
    return { paid: false, reason: "Balance unavailable." };
  }

  const split = splitWithdrawal(w.amount, decimals, bps);
  if (parseUnits(split.net, decimals) <= 0n) {
    return { paid: false, reason: "Payout amount is too small." };
  }

  try {
    const txid = await payUsdtFromHotWallet(w.address, split.net);
    await prisma.withdrawal.update({
      where: { id: w.id },
      data: { status: "paid", txid, processedAt: new Date() },
    });
    return { paid: true, txid };
  } catch (err) {
    // Leave it pending: the balance is already committed, so a later tick can
    // pay it without risking a double-spend.
    return { paid: false, reason: (err as Error).message };
  }
}

/**
 * Execute/reconcile a non-USDT withdrawal through ChangeNOW.
 *
 * Fail-closed: requires the existing global payout switch and a configured API
 * key. An existing providerRef is only polled, never re-created or re-funded.
 */
async function payCrossAssetNow(w: WithdrawalForPayout): Promise<InstantPayout> {
  if (process.env.AUTO_PAYOUT_ENABLED !== "true") {
    return { paid: false, reason: "Cross-asset payouts are disabled in safe mode." };
  }
  const config = multiAssetPayoutConfigFromEnv();
  if (!config.apiKey) {
    return { paid: false, reason: "Cross-asset payout provider is not configured." };
  }

  const client = new ChangeNowPayoutClient(defaultPayoutHttp(), config);
  const result = await payCrossAssetWithdrawal(w.id, {
    client,
    load: async (id) => {
      const row = await prisma.withdrawal.findUnique({ where: { id } });
      return row ? { ...row } : null;
    },
    update: async (id, patch) => {
      const data: Prisma.WithdrawalUpdateInput = {};
      if (typeof patch.status === "string") data.status = patch.status;
      if (typeof patch.note === "string") data.note = patch.note;
      if (typeof patch.provider === "string") data.provider = patch.provider;
      if (typeof patch.providerRef === "string") data.providerRef = patch.providerRef;
      if (typeof patch.payinAddress === "string") data.payinAddress = patch.payinAddress;
      if (typeof patch.payinAmount === "string") data.payinAmount = patch.payinAmount;
      if (typeof patch.quotedAmount === "string") data.quotedAmount = patch.quotedAmount;
      if (typeof patch.depositTxid === "string") data.depositTxid = patch.depositTxid;
      if (typeof patch.txid === "string") data.txid = patch.txid;
      if (patch.quoteExpiresAt instanceof Date) data.quoteExpiresAt = patch.quoteExpiresAt;
      if (patch.processedAt instanceof Date) data.processedAt = patch.processedAt;
      await prisma.withdrawal.update({ where: { id }, data });
    },
    netAmount: async (row) => {
      const decimals = settlementDecimals();
      const bps = (await getMerchantSettlement(row.merchantId)).commissionBps;
      const split = splitWithdrawal(row.amount, decimals, bps);
      if (parseUnits(split.net, decimals) <= 0n) {
        throw new Error("Payout amount is too small.");
      }
      return split.net;
    },
    sendDeposit: (payinAddress, amountUsdt) =>
      payUsdtFromHotWallet(payinAddress, amountUsdt),
    hotWalletAddress: () => getHotWalletAddress(),
  });

  if (result.state === "paid") return { paid: true, txid: result.txHash };
  if (result.state === "processing") {
    return {
      paid: false,
      reason: `Cross-asset payout ${result.providerRef || "order"} is processing.`,
    };
  }
  return { paid: false, reason: result.reason };
}

export type OperatorForward = {
  forwarded: boolean;
  /** USDT actually sent to the admin address this pass. */
  amountUsd: string;
  /** Surplus found above every merchant balance. */
  surplusUsd: string;
  reason?: string;
};

/**
 * Forward the operator's profit to the admin payout address.
 *
 * After merchants are paid, the only USDT left in the hot wallet beyond their
 * balances is the operator's: the gas + swap buffer the buyer paid and the
 * gateway commission. This sends that surplus on, keeping every merchant's
 * money untouched. It fails closed — if the merchant liability is unknown, or
 * the hot wallet is short, nothing moves.
 */
export async function forwardOperatorProfit(): Promise<OperatorForward> {
  const empty: OperatorForward = { forwarded: false, amountUsd: "0", surplusUsd: "0" };
  if (process.env.AUTO_PAYOUT_ENABLED !== "true") return empty;

  const admin = await getAdminPayoutAddress();
  if (!admin) return { ...empty, reason: "No admin payout address set." };

  const decimals = settlementDecimals();
  const hot = getHotWalletKey().address;
  if (admin.toLowerCase() === hot.toLowerCase()) {
    return { ...empty, reason: "Admin address is the hot wallet." };
  }

  let balance: bigint;
  try {
    balance = await usdtBalanceOf(hot);
  } catch {
    return { ...empty, reason: "Hot wallet balance unavailable." };
  }

  const liability = await getTotalMerchantLiability();
  if (liability === null) {
    return { ...empty, reason: "Merchant balances unavailable." };
  }

  const reserveUnits = parseUnits(String(OPERATOR_RESERVE_USD), decimals);
  if (balance <= liability + reserveUnits) {
    return { ...empty, reason: "No surplus above merchant balances." };
  }
  const surplus = balance - liability - reserveUnits;
  const surplusUsd = formatUnits(surplus, decimals);
  if (surplus < parseUnits(String(MIN_FORWARD_USD), decimals)) {
    return { ...empty, surplusUsd, reason: "Surplus below the forward minimum." };
  }

  try {
    const txid = await payUsdtFromHotWallet(admin, surplusUsd);
    console.log(`[payout] operator profit ${surplusUsd} USDT -> ${admin} tx=${txid}`);
    return { forwarded: true, amountUsd: surplusUsd, surplusUsd };
  } catch (err) {
    return {
      forwarded: false,
      amountUsd: "0",
      surplusUsd,
      reason: (err as Error).message,
    };
  }
}
