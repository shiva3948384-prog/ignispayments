// Fund sweeping: move confirmed deposits out of their per-invoice deposit
// address into the merchant's own wallet.
//
// Flow:
//   1. resolve the merchant's destination address for the payment's chain
//   2. derive the deposit address's signing key from the master seed
//   3. build + sign a transfer of the whole balance
//   4. broadcast it and record a Sweep row
//
// A Sweep row is written for every attempt (success, failure or skip), so the
// dashboard always shows what happened and why.
//
// Auto-sweeping is opt-in via SWEEP_ENABLED=true; manual sweeps through the API
// always work.

import type { Sweep } from "@prisma/client";

import { chainKey } from "@/lib/chains";
import { findCurrency, type Currency } from "@/lib/currencies";
import { prisma } from "@/lib/db";
import { formatUnits } from "@/lib/units";
import { deriveKey } from "@/lib/wallet";
import { broadcastEvm, evmReceipt, planEvmSweep } from "./evm";
import { broadcastUtxo, planUtxoSweep, utxoConfirmed } from "./utxo";
import { broadcastTron, planTronSweep, tronConfirmed } from "./tron";
import { broadcastSolana, planSolanaSweep, solanaConfirmed } from "./solana";
import { broadcastTon, planTonSweep, tonConfirmed } from "./ton";

export function serializeSweep(s: Sweep) {
  return {
    sweep_id: s.id,
    payment_id: s.paymentId,
    currency_id: s.currencyId,
    network: s.chainKey,
    from_address: s.fromAddress,
    to_address: s.toAddress,
    amount: s.amount,
    fee_amount: s.feeAmount,
    status: s.status,
    txid: s.txid,
    error: s.error,
    created_at: s.createdAt.toISOString(),
    updated_at: s.updatedAt.toISOString(),
  };
}

export async function getSweepDestination(
  merchantId: string,
  ck: string,
): Promise<string | null> {
  const row = await prisma.sweepDestination.findUnique({
    where: { merchantId_chainKey: { merchantId, chainKey: ck } },
    select: { address: true },
  });
  return row?.address ?? null;
}

export type PlannedSweep = {
  currency: Currency;
  chainKey: string;
  destination: string;
  amount: string;
  feeAmount: string;
  /** Signed raw transaction (chain-specific). */
  raw: string;
  /** Broadcasts `raw` and returns the transaction id. */
  broadcast: () => Promise<string>;
};

/**
 * Build and sign a sweep transaction without broadcasting it. Throws a
 * descriptive Error if the address is empty, unfunded or the chain is not
 * supported yet.
 */
export async function planSweep(args: {
  merchantId: string;
  currencyId: string;
  fromAddress: string;
  derivationIndex: number;
}): Promise<PlannedSweep> {
  const currency = findCurrency(args.currencyId);
  if (!currency) throw new Error(`Unknown currency ${args.currencyId}`);
  const ck = chainKey(currency);

  const destination = await getSweepDestination(args.merchantId, ck);
  if (!destination) {
    throw new Error(`No sweep destination configured for ${ck}.`);
  }

  const key = deriveKey(currency, args.derivationIndex);
  if (key.address !== args.fromAddress) {
    throw new Error("Derived address does not match the deposit address.");
  }

  switch (currency.family) {
    case "evm": {
      const plan = await planEvmSweep({
        networkCode: currency.networkCode,
        fromAddress: args.fromAddress,
        fromPrivateKey: key.privateKey,
        toAddress: destination,
        kind: currency.kind,
        contract: currency.contract,
      });
      return {
        currency,
        chainKey: ck,
        destination,
        amount: formatUnits(plan.movedAmount, currency.decimals),
        // Every EVM chain we support uses 18-decimal native gas.
        feeAmount: formatUnits(plan.feeWei, 18),
        raw: plan.raw,
        broadcast: () => broadcastEvm(currency.networkCode, plan.raw),
      };
    }
    case "bitcoin":
    case "litecoin":
    case "dogecoin": {
      const plan = await planUtxoSweep({
        currency,
        fromPrivateKey: key.privateKey,
        fromAddress: args.fromAddress,
        toAddress: destination,
      });
      return {
        currency,
        chainKey: ck,
        destination,
        amount: formatUnits(plan.movedAmount, currency.decimals),
        feeAmount: formatUnits(plan.feeAmount, currency.decimals),
        raw: plan.raw,
        broadcast: () => broadcastUtxo(currency.id, plan.raw),
      };
    }
    case "tron": {
      const plan = await planTronSweep({
        currency,
        fromAddress: args.fromAddress,
        fromPrivateKey: key.privateKey,
        toAddress: destination,
      });
      return {
        currency,
        chainKey: ck,
        destination,
        amount: formatUnits(plan.amount, currency.decimals),
        // TRX (and the sun fee unit) has 6 decimals.
        feeAmount: formatUnits(plan.feeSun, 6),
        raw: plan.payload.txID,
        broadcast: () => broadcastTron(plan.payload),
      };
    }
    case "solana": {
      const plan = await planSolanaSweep({
        currency,
        fromAddress: args.fromAddress,
        fromPrivateKey: key.privateKey,
        toAddress: destination,
      });
      return {
        currency,
        chainKey: ck,
        destination,
        amount: formatUnits(plan.amount, currency.decimals),
        // Fees are always paid in SOL (9 decimals), even for SPL sweeps.
        feeAmount: formatUnits(plan.feeLamports, 9),
        // The signed transaction is binary; keep a base64 copy for the log and
        // broadcast straight from the in-memory bytes.
        raw: Buffer.from(plan.wire).toString("base64"),
        broadcast: () => broadcastSolana(plan.wire),
      };
    }
    case "ton": {
      const plan = await planTonSweep({
        currency,
        fromAddress: args.fromAddress,
        fromPrivateKey: key.privateKey,
        toAddress: destination,
      });
      return {
        currency,
        chainKey: ck,
        destination,
        amount: formatUnits(plan.amount, currency.decimals),
        // TON fees are denominated in nanoTON (9 decimals).
        feeAmount: formatUnits(plan.feeNano, 9),
        raw: plan.boc,
        broadcast: () => broadcastTon(plan.boc),
      };
    }
    default:
      throw new Error(`Sweeping is not implemented for ${currency.family} yet.`);
  }
}

/**
 * Sweep one deposit address and persist the outcome. Never throws for the
 * expected failure modes (no destination, empty address, unsupported chain) —
 * it records a `skipped`/`failed` row instead, so callers can fire-and-forget.
 */
export async function sweepDepositAddress(args: {
  merchantId: string;
  paymentId?: string | null;
  currencyId: string;
  fromAddress: string;
  derivationIndex: number;
}): Promise<Sweep> {
  const currency = findCurrency(args.currencyId);
  const ck = currency ? chainKey(currency) : "unknown";
  const base = {
    merchantId: args.merchantId,
    paymentId: args.paymentId ?? null,
    currencyId: args.currencyId,
    chainKey: ck,
    fromAddress: args.fromAddress,
  };

  // Don't double-spend: if a sweep is already in flight (or done) for this
  // address, leave it alone.
  const active = await prisma.sweep.findFirst({
    where: { fromAddress: args.fromAddress, status: { in: ["pending", "sent", "confirmed"] } },
    select: { id: true },
  });
  if (active) {
    return prisma.sweep.findUniqueOrThrow({ where: { id: active.id } });
  }

  let planned: PlannedSweep;
  try {
    planned = await planSweep(args);
  } catch (err) {
    return prisma.sweep.create({
      data: {
        ...base,
        toAddress: (await getSweepDestination(args.merchantId, ck)) ?? "",
        amount: "0",
        status: "skipped",
        error: (err as Error).message,
      },
    });
  }

  try {
    const txid = await planned.broadcast();
    return await prisma.sweep.create({
      data: {
        ...base,
        toAddress: planned.destination,
        amount: planned.amount,
        feeAmount: planned.feeAmount,
        status: "sent",
        txid,
      },
    });
  } catch (err) {
    return prisma.sweep.create({
      data: {
        ...base,
        toAddress: planned.destination,
        amount: planned.amount,
        feeAmount: planned.feeAmount,
        status: "failed",
        error: (err as Error).message,
      },
    });
  }
}

/** Returns true if confirmed, false if failed, null while still pending. */
async function confirmationStatus(sweep: Sweep): Promise<boolean | null> {
  if (!sweep.txid) return null;
  const currency = findCurrency(sweep.currencyId);
  if (!currency) return null;

  if (currency.family === "evm") {
    const receipt = await evmReceipt(currency.networkCode, sweep.txid);
    if (!receipt) return null;
    return receipt.status === 1;
  }
  if (currency.family === "bitcoin" || currency.family === "litecoin" || currency.family === "dogecoin") {
    return utxoConfirmed(currency.id, sweep.txid);
  }
  if (currency.family === "tron") {
    return tronConfirmed(sweep.txid);
  }
  if (currency.family === "solana") {
    return solanaConfirmed(sweep.txid);
  }
  if (currency.family === "ton") {
    return tonConfirmed({ fromAddress: sweep.fromAddress, toAddress: sweep.toAddress });
  }
  return null;
}

/**
 * Confirm already-broadcast sweeps by checking their status, and (when
 * SWEEP_ENABLED=true) auto-sweep freshly finished payments.
 */
export async function runSweepTick(): Promise<{ confirmed: number; swept: number; errors: number }> {
  const result = { confirmed: 0, swept: 0, errors: 0 };

  // 1. Confirm sent sweeps.
  const sent = await prisma.sweep.findMany({
    where: { status: "sent", txid: { not: null } },
    orderBy: { updatedAt: "asc" },
    take: 50,
  });
  for (const s of sent) {
    try {
      const confirmed = await confirmationStatus(s);
      if (confirmed === null) continue;
      await prisma.sweep.update({
        where: { id: s.id },
        data: confirmed
          ? { status: "confirmed" }
          : { status: "failed", error: "Transaction failed on-chain." },
      });
      if (confirmed) result.confirmed++;
    } catch (err) {
      result.errors++;
      console.error(`[sweep] confirm ${s.id} failed:`, (err as Error).message);
    }
  }

  // 2. Auto-sweep finished payments that have never been swept.
  //    Skipped while auto-payout is on: deposits then consolidate/convert to
  //    the hot wallet and the gateway pays merchants from there, so sweeping to
  //    per-merchant destinations would double-move the money.
  if (
    process.env.SWEEP_ENABLED === "true" &&
    process.env.AUTO_PAYOUT_ENABLED !== "true"
  ) {
    const finished = await prisma.payment.findMany({
      where: { status: "finished", sweeps: { none: {} } },
      orderBy: { updatedAt: "asc" },
      take: 10,
    });
    for (const p of finished) {
      // Skip dust: auto-sweep only moves worth >= $1 (operator can force).
      const usd = Number(p.baseAmount);
      if (!Number.isFinite(usd) || usd < 1) continue;
      try {
        const sweep = await sweepDepositAddress({
          merchantId: p.merchantId,
          paymentId: p.id,
          currencyId: p.currencyId,
          fromAddress: p.address,
          derivationIndex: p.derivationIndex,
        });
        if (sweep.status === "sent") result.swept++;
      } catch (err) {
        result.errors++;
        console.error(`[sweep] auto ${p.id} failed:`, (err as Error).message);
      }
    }
  }

  return result;
}
