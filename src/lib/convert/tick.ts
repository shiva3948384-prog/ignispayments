// Auto-conversion tick: turn finished non-settlement deposits into USDT-BEP20
// in the gateway hot wallet.
//
// Chain coverage:
//   * USDT-BEP20  -> already the settlement coin; handled by consolidate.ts.
//   * BNB (BSC)   -> same-chain PancakeSwap swap to USDT-BEP20 (this module).
//   * every other coin (TON/SOL/TRX/BTC/ETH/POL/AVAX/...) needs a bridge, so it
//     is left at its deposit address and shown in the admin console for a
//     batched, operator-run conversion. Nothing is moved until it is worth it.
//
// Auto-swap is opt-in via SWAP_ENABLED.

import type { Payment } from "@prisma/client";

import { evmRpcUrls } from "@/lib/chains";
import { findCurrency } from "@/lib/currencies";
import { prisma } from "@/lib/db";
import { getSettlementDestination } from "@/lib/payout";
import { getUsdPrices } from "@/lib/pricing";
import { rpcCall } from "@/lib/rpc";
import { MIN_SWEEP_USD } from "@/lib/sweep/consolidate";
import { formatUnits } from "@/lib/units";
import { deriveKey } from "@/lib/wallet";
import { autoConvertDecision } from "./decision";
import { swapBnbToUsdt } from "./bsc";

const NETWORK = "BEP20";
const SWAP_GAS_LIMIT = 300_000n;

const CLAIM_TTL_MS = 5 * 60_000;

async function claim(paymentId: string): Promise<boolean> {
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

async function release(paymentId: string): Promise<void> {
  try {
    await prisma.payment.updateMany({
      where: { id: paymentId, settledAt: null },
      data: { settleClaimAt: null },
    });
  } catch {
    /* stale claims self-expire */
  }
}

export type SwapTick = { swapped: number; held: number; errors: number };

/**
 * Swap finished BNB deposits to USDT-BEP20 in the hot wallet. Only BNB is
 * handled automatically; everything else is held for a manual batch.
 */
export async function runSwapTick(limit = 3): Promise<SwapTick> {
  const result: SwapTick = { swapped: 0, held: 0, errors: 0 };
  if (process.env.SWAP_ENABLED !== "true") return result;

  let payments: Payment[];
  try {
    payments = await prisma.payment.findMany({
      where: { status: "finished", settledAt: null, currencyId: "BNB" },
      orderBy: { updatedAt: "asc" },
      take: limit,
    });
  } catch {
    return result;
  }

  for (const payment of payments) {
    try {
      const valueUsd = Number(payment.baseAmount);
      const bufferUsd = await feeBufferUsd(payment);
      const decision = autoConvertDecision({
        valueUsd,
        minUsd: MIN_SWEEP_USD,
        feeBufferUsd: bufferUsd,
        // Same-chain BSC swap: only gas + a little slippage, well under the
        // $0.01 gas fee the buyer already paid.
        costUsd: 0.01,
      });
      if (decision.action === "hold") {
        result.held++;
        continue;
      }

      if (!(await claim(payment.id))) {
        result.held++;
        continue;
      }
      try {
        const currency = findCurrency("BNB");
        if (!currency) throw new Error("BNB currency missing");
        const key = deriveKey(currency, payment.derivationIndex);
        if (key.address.toLowerCase() !== payment.address.toLowerCase()) {
          throw new Error("Derived address mismatch");
        }

        const urls = evmRpcUrls(NETWORK);
        const gasPrice = BigInt(await rpcCall<string>(urls, "eth_gasPrice", []));
        const balHex = await rpcCall<string>(urls, "eth_getBalance", [
          payment.address,
          "latest",
        ]);
        const balance = balHex ? BigInt(balHex) : 0n;
        // Keep enough BNB behind for the swap's own gas (with headroom).
        const reserve = SWAP_GAS_LIMIT * gasPrice * 2n;
        if (balance <= reserve) {
          result.held++;
          continue;
        }
        const amountInWei = balance - reserve;

        const to = await getSettlementDestination();
        if (!to) {
          result.held++;
          continue;
        }
        const { txid, plan } = await swapBnbToUsdt({
          fromAddress: payment.address,
          fromPrivateKey: key.privateKey,
          toAddress: to,
          amountInWei,
        });

        await prisma.sweep.create({
          data: {
            merchantId: payment.merchantId,
            paymentId: payment.id,
            currencyId: "BNB",
            chainKey: `evm:${NETWORK}`,
            fromAddress: payment.address,
            toAddress: to,
            amount: formatUnits(plan.amountInWei, currency.decimals),
            feeAmount: formatUnits(plan.feeWei, 18),
            status: "sent",
            txid,
          },
        });
        await prisma.payment.update({
          where: { id: payment.id },
          data: { settledAt: new Date(), sweepTxid: txid, payoutAddress: to },
        });
        result.swapped++;
      } finally {
        await release(payment.id);
      }
    } catch (err) {
      result.errors++;
      console.error(`[swap] ${payment.id} failed:`, (err as Error).message);
    }
  }

  return result;
}

/** USD value of the gas + swap fees the buyer paid on this invoice. */
async function feeBufferUsd(payment: Payment): Promise<number> {
  try {
    const prices = await getUsdPrices();
    const price = prices[payment.currencyId] ?? 0;
    const fees =
      Number(payment.networkFee || "0") + Number(payment.feeAmount || "0");
    const usd = fees * price;
    return Number.isFinite(usd) ? usd : 0;
  } catch {
    return 0;
  }
}

/** Payments waiting for a manual cross-chain conversion, newest first. */
export async function pendingConversions(take = 25): Promise<
  { id: string; currencyId: string; symbol: string; baseAmount: string; address: string }[]
> {
  const rows = await prisma.payment.findMany({
    where: {
      status: "finished",
      settledAt: null,
      currencyId: { notIn: ["USDT.BEP20", "BNB"] },
    },
    orderBy: { updatedAt: "asc" },
    take,
    select: {
      id: true,
      currencyId: true,
      symbol: true,
      baseAmount: true,
      address: true,
    },
  });
  return rows;
}
