// Underpayment tolerance + actual-paid crediting (offline).
//
//   npx tsx scripts/tolerance-test.ts

import { findCurrency } from "../src/lib/currencies";
import { evaluatePayment } from "../src/lib/watcher/evaluate";
import { creditedUsd } from "../src/lib/settlement";
import { parseUnits } from "../src/lib/units";
import type { Payment } from "@prisma/client";
import type { Currency } from "../src/lib/currencies";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  + ${label}`);
  } else {
    failed++;
    console.log(`  - ${label}${detail ? ` -- ${detail}` : ""}`);
  }
}
function eq(label: string, got: unknown, want: unknown): void {
  check(label, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

const currency = findCurrency("USDT.BEP20") as Currency;
const d = currency.decimals;
const minConf = currency.minConfirmations;

function payment(over: Partial<Payment> = {}): Payment {
  const now = Date.now();
  return {
    id: "p_test",
    merchantId: "m_test",
    orderId: null,
    currencyId: "USDT.BEP20",
    symbol: "USDT",
    network: "BEP20",
    decimals: d,
    amount: "1." + "0".repeat(d),
    amountReceived: "0",
    baseAmount: "1." + "0".repeat(18),
    feeAmount: "0",
    networkFee: "0",
    toleranceAmount: "0",
    netAmount: "1." + "0".repeat(18),
    feeMode: "payer",
    payoutAddress: null,
    settledAt: null,
    sweepTxid: null,
    settleClaimAt: null,
    address: "0x0",
    derivationIndex: 1,
    status: "waiting",
    confirmations: 0,
    txid: null,
    detectedHeight: null,
    lastCheckedAt: null,
    callbackUrl: null,
    successUrl: null,
    description: null,
    cancelUrl: null,
    partiallyPaidUrl: null,
    refundAddress: null,
    refundedAmount: "0",
    cancelledAt: null,
    expiresAt: new Date(now + 3600_000),
    createdAt: new Date(now),
    updatedAt: new Date(now),
    ...over,
  } as unknown as Payment;
}

function status(args: {
  amount: string;
  received: string;
  toleranceUsd: string;
  expired?: boolean;
}): string {
  const detectedHeight = 100;
  const tipHeight = detectedHeight + minConf - 1;
  const r = evaluatePayment({
    payment: payment({
      amount: args.amount,
      toleranceAmount: args.toleranceUsd,
      status: "waiting",
      detectedHeight: args.received === "0" ? null : detectedHeight,
      expiresAt: new Date(Date.now() + (args.expired ? -1000 : 3600_000)),
    }),
    currency,
    reading: { balance: parseUnits(args.received, d), txid: "0xabc" },
    tipHeight,
  });
  return r.status;
}

// ---- tolerance acceptance --------------------------------------------------
eq("under amount but within tolerance -> accepted", status({
  amount: "1." + "0".repeat(d), received: "0.9" + "0".repeat(d - 1), toleranceUsd: "0.1" + "0".repeat(d - 1),
}), "finished");

eq("below tolerance -> partially paid", status({
  amount: "1." + "0".repeat(d), received: "0.89" + "0".repeat(d - 2), toleranceUsd: "0.1" + "0".repeat(d - 1),
}), "partially_paid");

eq("exact amount -> finished", status({
  amount: "1." + "0".repeat(d), received: "1." + "0".repeat(d), toleranceUsd: "0.1" + "0".repeat(d - 1),
}), "finished");

eq("over amount -> overpaid", status({
  amount: "1." + "0".repeat(d), received: "1.05" + "0".repeat(d - 2), toleranceUsd: "0.1" + "0".repeat(d - 1),
}), "overpaid");

eq("no tolerance, one unit short -> partially paid", status({
  amount: "1." + "0".repeat(d), received: "0.99" + "0".repeat(d - 2), toleranceUsd: "0",
}), "partially_paid");

eq("expired + below tolerance -> underpaid", status({
  amount: "1." + "0".repeat(d), received: "0.5" + "0".repeat(d - 1), toleranceUsd: "0.1" + "0".repeat(d - 1), expired: true,
}), "underpaid");

eq("expired + within tolerance -> still accepted", status({
  amount: "1." + "0".repeat(d), received: "0.95" + "0".repeat(d - 2), toleranceUsd: "0.1" + "0".repeat(d - 1), expired: true,
}), "finished");

// ---- creditedUsd -----------------------------------------------------------
const pay = (over: Partial<{ amount: string; amountReceived: string; baseAmount: string; networkFee: string; feeAmount: string }>) => ({
  decimals: d,
  amount: "1." + "0".repeat(d),
  amountReceived: "1." + "0".repeat(d),
  baseAmount: "1." + "0".repeat(18),
  networkFee: "0",
  feeAmount: "0",
  ...over,
});

eq("exact payment credits the list price", creditedUsd(pay({})), "1." + "0".repeat(18));
eq("underpayment credits proportionally less", creditedUsd(
  pay({ amountReceived: "0.9" + "0".repeat(d - 1) }),
), "0.9" + "0".repeat(17));
eq("gas + swap are excluded from the credit", creditedUsd(
  pay({ amount: "1.015" + "0".repeat(d - 3), amountReceived: "1.015" + "0".repeat(d - 3), networkFee: "0.01" + "0".repeat(d - 2), feeAmount: "0.005" + "0".repeat(d - 3) }),
), "1." + "0".repeat(18));
eq("received below fees -> zero credit", creditedUsd(
  pay({ amountReceived: "0.002" + "0".repeat(d - 3), networkFee: "0.01" + "0".repeat(d - 2), feeAmount: "0.005" + "0".repeat(d - 3) }),
), "0." + "0".repeat(18));

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
