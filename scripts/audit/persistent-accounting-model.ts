// AUDIT — Round 3 persistent-accounting model (pure, hermetic).
//
//   npx tsx scripts/audit/persistent-accounting-model.ts
//
// Proves the chart of accounts + entry builder in
// src/lib/audit/persistent/accounts.ts is complete, balanced and protects
// merchant funds. The actual PostgreSQL persistence is exercised separately by
// scripts/audit/postgres-round3.ts.

import {
  ACCOUNTS,
  ACCOUNT_CATEGORIES,
  MERCHANT_ACCOUNTS,
  REVENUE_ACCOUNTS,
  assertBalanced,
  buildJournalEntry,
  entryBalance,
  entryIdempotencyKey,
  merchantProtection,
  reverseJournalEntry,
  accountDef,
  type JournalEvent,
  type JournalLine,
} from "../../src/lib/audit/persistent/accounts";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(label: string, got: unknown, want: unknown): void {
  check(label, got === want, `got ${String(got)} want ${String(want)}`);
}
function throws(label: string, fn: () => unknown, code: string): void {
  try {
    fn();
    check(label, false, "did not throw");
  } catch (err) {
    const got = err instanceof Error && "code" in err ? String((err as { code: unknown }).code) : "?";
    check(label, got === code, `got ${got} want ${code}`);
  }
}

const INR = "INR";
const USDT = "USDT";

function balanced(label: string, event: JournalEvent): JournalLine[] {
  const lines = buildJournalEntry(event);
  const b = assertBalanced(lines);
  check(label, b.balanced && b.debitsMinor === b.creditsMinor);
  return lines;
}

console.log("\n==== chart of accounts ====");
eq("14 required account categories", ACCOUNT_CATEGORIES.length, 14);
eq("one or more accounts per category", new Set(ACCOUNTS.map((a) => a.category)).size, 14);
eq("account codes are unique", new Set(ACCOUNTS.map((a) => a.code)).size, ACCOUNTS.length);
check(
  "merchant-owned accounts are credit-normal",
  MERCHANT_ACCOUNTS.every((c) => accountDef(c).normalSide === "credit"),
);
check(
  "revenue accounts are credit-normal",
  REVENUE_ACCOUNTS.every((c) => accountDef(c).normalSide === "credit"),
);
check(
  "expense accounts are debit-normal",
  ACCOUNTS.filter((a) => a.expense).every((a) => a.normalSide === "debit"),
);
check(
  "no account is both revenue and expense",
  ACCOUNTS.every((a) => !(a.revenue && a.expense)),
);
check("operator revenue control exists", accountDef("REV_OPERATOR_CONTROL").revenue);

console.log("\n==== every event balances ====");
balanced("deposit pending", { type: "DEPOSIT_PENDING", currency: USDT, amountMinor: 10_000n });
balanced("deposit confirmed", { type: "DEPOSIT_CONFIRMED", currency: USDT, amountMinor: 10_000n });
balanced("gateway fee", { type: "GATEWAY_FEE", currency: USDT, amountMinor: 30n });
balanced("settlement", { type: "SETTLEMENT", currency: USDT, amountMinor: 9_970n });
balanced("exchange settled", {
  type: "EXCHANGE_SETTLED",
  currency: USDT,
  amountMinor: 5_000n,
  swapMinor: 15n,
});
balanced("exchange failed", { type: "EXCHANGE_FAILED", currency: USDT, amountMinor: 5_000n });
balanced("withdrawal reserved", { type: "WITHDRAWAL_RESERVED", currency: USDT, amountMinor: 4_000n });
balanced("withdrawal paid", { type: "WITHDRAWAL_PAID", currency: USDT, amountMinor: 4_000n });
balanced("withdrawal failed", { type: "WITHDRAWAL_FAILED", currency: USDT, amountMinor: 4_000n });
balanced("payout reserved", { type: "PAYOUT_RESERVED", currency: USDT, amountMinor: 1_000n });
balanced("payout item paid", {
  type: "PAYOUT_ITEM_PAID",
  currency: USDT,
  principalMinor: 900n,
  feeMinor: 13n,
  gasMinor: 4n,
  swapMinor: 3n,
  liquidityMinor: 2n,
});
balanced("payout batch released", { type: "PAYOUT_BATCH_RELEASED", currency: USDT, amountMinor: 1_000n });
balanced("refund reserved", { type: "REFUND_RESERVED", currency: USDT, amountMinor: 500n });
balanced("refund paid", { type: "REFUND_PAID", currency: USDT, amountMinor: 500n });
balanced("refund failed", { type: "REFUND_FAILED", currency: USDT, amountMinor: 500n });
balanced("network cost", { type: "NETWORK_COST", currency: USDT, amountMinor: 4n });
balanced("liquidity cost", { type: "LIQUIDITY_COST", currency: USDT, amountMinor: 2n });

console.log("\n==== merchant protection ====");
const payoutLines = buildJournalEntry({
  type: "PAYOUT_ITEM_PAID",
  currency: USDT,
  principalMinor: 900n,
  feeMinor: 13n,
  gasMinor: 4n,
  swapMinor: 3n,
  liquidityMinor: 2n,
});
const protection = merchantProtection(payoutLines);
eq("payout revenue = fee + swap only", protection.revenueCreditsMinor, 16n);
eq("principal never reaches revenue", protection.principalExcludedFromRevenue, true);
eq("payout debit = total debit", protection.merchantDebitsMinor, 922n);

for (const event of [
  { type: "GATEWAY_FEE", currency: USDT, amountMinor: 30n },
  { type: "EXCHANGE_SETTLED", currency: USDT, amountMinor: 100n, swapMinor: 1n },
] as JournalEvent[]) {
  const p = merchantProtection(buildJournalEntry(event));
  check(`${event.type}: revenue is fee-only`, p.revenueCreditsMinor > 0n && p.principalExcludedFromRevenue);
}

const deposit = buildJournalEntry({ type: "DEPOSIT_CONFIRMED", currency: USDT, amountMinor: 10_000n });
eq("confirmed deposit credits merchant, not revenue", merchantProtection(deposit).revenueCreditsMinor, 0n);
eq("merchant liability credit is the deposit amount", merchantProtection(deposit).merchantCreditsMinor, 10_000n);

console.log("\n==== reversal & precision ====");
const original = buildJournalEntry({ type: "WITHDRAWAL_RESERVED", currency: USDT, amountMinor: 4_000n });
const reversed = reverseJournalEntry(original);
check("reversal balances", assertBalanced(reversed).balanced);
eq(
  "reversal flips the debit side",
  reversed[0].debitMinor,
  original[0].creditMinor,
);
eq(
  "reversal flips the credit side",
  reversed[1].creditMinor,
  original[1].debitMinor,
);

const huge = 10n ** 30n + 1n;
const hugeLines = buildJournalEntry({ type: "WITHDRAWAL_RESERVED", currency: USDT, amountMinor: huge });
eq("bigint precision preserved (10^30 + 1)", hugeLines[0].debitMinor, huge);

console.log("\n==== rejections ====");
throws(
  "zero amount rejected",
  () => buildJournalEntry({ type: "WITHDRAWAL_RESERVED", currency: USDT, amountMinor: 0n }),
  "INVALID_AMOUNT:amountMinor",
);
throws(
  "negative amount rejected",
  () => buildJournalEntry({ type: "WITHDRAWAL_RESERVED", currency: USDT, amountMinor: -1n }),
  "INVALID_AMOUNT:amountMinor",
);
throws(
  "unknown account rejected",
  () =>
    assertBalanced([
      { accountCode: "NOPE", debitMinor: 1n, creditMinor: 0n },
      { accountCode: "ASSET_SETTLED", debitMinor: 0n, creditMinor: 1n },
    ]),
  "UNKNOWN_ACCOUNT:NOPE",
);
throws(
  "both sides on one line rejected",
  () =>
    assertBalanced([
      { accountCode: "ASSET_SETTLED", debitMinor: 1n, creditMinor: 1n },
      { accountCode: "LIAB_MERCHANT_AVAILABLE", debitMinor: 1n, creditMinor: 1n },
    ]),
  "BOTH_SIDES",
);
throws(
  "zero line rejected",
  () =>
    assertBalanced([
      { accountCode: "ASSET_SETTLED", debitMinor: 0n, creditMinor: 0n },
      { accountCode: "LIAB_MERCHANT_AVAILABLE", debitMinor: 0n, creditMinor: 0n },
    ]),
  "ZERO_LINE",
);
throws(
  "unbalanced entry rejected",
  () =>
    assertBalanced([
      { accountCode: "ASSET_SETTLED", debitMinor: 10n, creditMinor: 0n },
      { accountCode: "LIAB_MERCHANT_AVAILABLE", debitMinor: 0n, creditMinor: 9n },
    ]),
  "UNBALANCED",
);
throws(
  "single-line entry rejected",
  () => assertBalanced([{ accountCode: "ASSET_SETTLED", debitMinor: 1n, creditMinor: 0n }]),
  "TOO_FEW_LINES",
);

console.log("\n==== idempotency keys ====");
eq(
  "idempotency key is deterministic",
  entryIdempotencyKey("WITHDRAWAL_PAID", "wd_1"),
  "WITHDRAWAL_PAID:wd_1",
);
check(
  "different events have different keys",
  entryIdempotencyKey("WITHDRAWAL_PAID", "wd_1") !== entryIdempotencyKey("REFUND_PAID", "wd_1"),
);
throws(
  "blank reference rejected",
  () => entryIdempotencyKey("WITHDRAWAL_PAID", "   "),
  "MISSING_REFERENCE",
);

const count = entryBalance(payoutLines);
check("entryBalance exposes the exact totals", count.debitsMinor === 922n && count.creditsMinor === 922n);

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);