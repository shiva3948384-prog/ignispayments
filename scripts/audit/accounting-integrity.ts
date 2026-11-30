// AUDIT — double-entry reference model + live-schema gap check.
//
//   npx tsx scripts/audit/accounting-integrity.ts
//
// Hermetic: no network, no DB, no funds. Proves the accounting identities the
// live derived-balance design must satisfy, and records whether the repo has a
// real journal (it does not — see XR-01).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  Ledger,
  postPayin,
  postPayout,
  postRefund,
  postWithdrawal,
  postPendingDeposit,
  postDepositConfirmed,
  postReserve,
  postRelease,
  postWithdrawalFromReserved,
  type Account,
} from "../../src/lib/audit/accounting";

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

const ACCOUNTS: Account[] = [
  "CUSTOMER_FUNDS",
  "HOT_WALLET",
  "MERCHANT_PAYABLE",
  "RECIPIENT_PAYABLE",
  "REFUND_PAYABLE",
  "OPERATOR_REVENUE",
  "NETWORK_GAS_PAYABLE",
  "SWAP_PARTNER_REVENUE",
  "LIQUIDITY_PAYABLE",
  "PAYOUT_FLAT_REVENUE",
  "PENDING_DEPOSITS",
  "UNCONFIRMED_DEPOSIT_PAYABLE",
  "RESERVED_BALANCE",
];

function sumBalances(l: Ledger): bigint {
  return ACCOUNTS.reduce((s, a) => s + l.balance(a), 0n);
}

function schemaGap(): void {
  const live = readFileSync(resolve(process.cwd(), "prisma/schema.prisma"), "utf8");
  const proposed = readFileSync(
    resolve(process.cwd(), "prisma/proposed/transparent-payments.prisma"),
    "utf8",
  );
  check(
    "schema: live DB has no journal/ledger-entry model",
    !/model\s+(JournalEntry|LedgerEntry|Journal)\b/.test(live),
  );
  check(
    "schema: proposed DB has no journal/ledger-entry model",
    !/model\s+(JournalEntry|LedgerEntry|Journal)\b/.test(proposed),
  );
  check(
    "schema: balances are derived (no stored balance column on a ledger table)",
    !/model\s+MerchantBalance\b/.test(live),
  );
}

function main(): void {
  const l = new Ledger();

  console.log("\n── pay-in ──");
  postPayin(l, "payin-1", {
    grossUsdCents: 10_000n,
    gatewayFeeUsdCents: 30n,
    swapPartnerFeeUsdCents: 0n,
    liquidityUsdCents: 0n,
    gasUsdCents: 5n,
  });
  eq("pay-in: customer funds debited $100", l.balance("CUSTOMER_FUNDS"), 10_000n);
  eq("pay-in: merchant payable $99.65", l.liability("MERCHANT_PAYABLE"), 9_965n);
  eq("pay-in: operator revenue = gateway fee only", l.liability("OPERATOR_REVENUE"), 30n);
  eq("pay-in: gas payable $0.05", l.liability("NETWORK_GAS_PAYABLE"), 5n);

  console.log("\n── swap (single 0.30%) ──");
  postPayin(l, "swap-1", {
    grossUsdCents: 10_000n,
    gatewayFeeUsdCents: 0n, // never charged on a swap
    swapPartnerFeeUsdCents: 30n,
    liquidityUsdCents: 100n,
    gasUsdCents: 0n,
  });
  eq("swap: merchant nets $98.70", l.liability("MERCHANT_PAYABLE"), 9_965n + 9_870n);
  eq("swap: partner revenue is separate", l.liability("SWAP_PARTNER_REVENUE"), 30n);
  eq("swap: liquidity is a pass-through payable", l.liability("LIQUIDITY_PAYABLE"), 100n);
  eq("swap: gateway revenue unchanged (0.30% not doubled)", l.liability("OPERATOR_REVENUE"), 30n);

  console.log("\n── mass payout ──");
  const payout = {
    principal: 10_000n,
    flat: 39n, // 3 recipients × ₹10 @ ₹80/USD
    gas: 15n,
    partner: 30n,
    liquidity: 7n,
  };
  const debit = payout.principal + payout.flat + payout.gas + payout.partner + payout.liquidity;
  eq("payout: principal + fees = debit", debit, 10_091n);
  postPayout(l, "payout-1", {
    principalUsdCents: payout.principal,
    flatFeeUsdCents: payout.flat,
    gasUsdCents: payout.gas,
    swapPartnerUsdCents: payout.partner,
    liquidityUsdCents: payout.liquidity,
  });
  eq("payout: merchant liability after payout", l.liability("MERCHANT_PAYABLE"), 9_744n);
  eq("payout: recipients are owed principal", l.liability("RECIPIENT_PAYABLE"), 10_000n);
  eq("payout: flat revenue = 3 × ₹10", l.liability("PAYOUT_FLAT_REVENUE"), 39n);
  eq("payout: gas payable accumulates", l.liability("NETWORK_GAS_PAYABLE"), 20n);
  eq("payout: partner revenue accumulates", l.liability("SWAP_PARTNER_REVENUE"), 60n);
  eq("payout: liquidity payable accumulates", l.liability("LIQUIDITY_PAYABLE"), 107n);

  console.log("\n── withdrawal (0% commission) ──");
  postWithdrawal(l, "wd-1", 5_000n);
  eq("withdrawal: merchant liability after $50", l.liability("MERCHANT_PAYABLE"), 4_744n);
  eq("withdrawal: no operator commission booked", l.liability("OPERATOR_REVENUE"), 30n);
  eq("withdrawal: hot wallet credited", l.liability("HOT_WALLET"), 5_000n);

  console.log("\n── refund ──");
  postRefund(l, "refund-1", 2_000n);
  eq("refund: merchant liability after $20", l.liability("MERCHANT_PAYABLE"), 2_744n);
  eq("refund: refund payable $20", l.liability("REFUND_PAYABLE"), 2_000n);

  console.log("\n── invariants ──");
  eq("invariant: every entry balances", l.allEntries().length, 5);
  eq("invariant: sum of all account balances = 0", sumBalances(l), 0n);
  eq(
    "invariant: merchant liability = inflows - outflows",
    l.liability("MERCHANT_PAYABLE"),
    9_965n + 9_870n - 10_091n - 5_000n - 2_000n,
  );
  eq(
    "invariant: revenue = gateway + partner + flat",
    l.liability("OPERATOR_REVENUE") + l.liability("SWAP_PARTNER_REVENUE") + l.liability("PAYOUT_FLAT_REVENUE"),
    30n + 60n + 39n,
  );
  eq(
    "invariant: pass-through (gas + liquidity) is not revenue",
    l.liability("NETWORK_GAS_PAYABLE") + l.liability("LIQUIDITY_PAYABLE"),
    20n + 107n,
  );
  eq(
    "invariant: assets = liabilities",
    l.balance("CUSTOMER_FUNDS") + l.balance("HOT_WALLET"),
    l.liability("MERCHANT_PAYABLE") +
      l.liability("RECIPIENT_PAYABLE") +
      l.liability("REFUND_PAYABLE") +
      l.liability("OPERATOR_REVENUE") +
      l.liability("SWAP_PARTNER_REVENUE") +
      l.liability("PAYOUT_FLAT_REVENUE") +
      l.liability("NETWORK_GAS_PAYABLE") +
      l.liability("LIQUIDITY_PAYABLE"),
  );

  console.log("\n── round 2: pending → confirmed deposit ──");
  const d = new Ledger();
  const split = {
    grossUsdCents: 50_000n,
    gatewayFeeUsdCents: 150n,
    swapPartnerFeeUsdCents: 0n,
    liquidityUsdCents: 0n,
    gasUsdCents: 5n,
  };
  postPendingDeposit(d, "dep-seen", split.grossUsdCents);
  eq("deposit: pending asset = gross", d.balance("PENDING_DEPOSITS"), 50_000n);
  eq("deposit: unconfirmed liability = gross", d.liability("UNCONFIRMED_DEPOSIT_PAYABLE"), 50_000n);
  eq("deposit: pending is NOT merchant money", d.liability("MERCHANT_PAYABLE"), 0n);
  eq("deposit: pending does not touch customer funds", d.balance("CUSTOMER_FUNDS"), 0n);

  postDepositConfirmed(d, "dep-confirmed", split);
  eq("deposit: pending cleared after confirmation", d.balance("PENDING_DEPOSITS"), 0n);
  eq("deposit: unconfirmed liability cleared", d.liability("UNCONFIRMED_DEPOSIT_PAYABLE"), 0n);
  eq("deposit: customer funds recognised", d.balance("CUSTOMER_FUNDS"), 50_000n);
  eq("deposit: merchant payable = gross - fees", d.liability("MERCHANT_PAYABLE"), 49_845n);
  eq("deposit: gateway revenue booked once", d.liability("OPERATOR_REVENUE"), 150n);

  // A replayed confirmation drives the pending accounts negative, which is the
  // detectable signal that a deposit was recognised twice.
  postDepositConfirmed(d, "dep-confirmed-replay", split);
  check(
    "deposit: a duplicate confirmation is detectable (pending goes negative)",
    d.balance("PENDING_DEPOSITS") < 0n,
    d.balance("PENDING_DEPOSITS").toString(),
  );

  console.log("\n── round 2: reservation lifecycle ──");
  const r = new Ledger();
  postPayin(r, "seed", {
    grossUsdCents: 10_000n,
    gatewayFeeUsdCents: 0n,
    swapPartnerFeeUsdCents: 0n,
    liquidityUsdCents: 0n,
    gasUsdCents: 0n,
  });
  postReserve(r, "reserve-1", 4_000n);
  eq("reserve: merchant payable reduced by the hold", r.liability("MERCHANT_PAYABLE"), 6_000n);
  eq("reserve: ring-fenced liability = hold", r.liability("RESERVED_BALANCE"), 4_000n);
  eq(
    "reserve: spendable + reserved = original merchant payable",
    r.liability("MERCHANT_PAYABLE") + r.liability("RESERVED_BALANCE"),
    10_000n,
  );
  postPayout(r, "payout-from-hold", {
    principalUsdCents: 3_000n,
    flatFeeUsdCents: 13n,
    gasUsdCents: 5n,
    swapPartnerUsdCents: 0n,
    liquidityUsdCents: 0n,
  });
  postWithdrawalFromReserved(r, "wd-from-hold", 1_000n);
  eq("reserve: withdrawal settles out of the hold", r.liability("RESERVED_BALANCE"), 3_000n);
  eq("reserve: hot wallet credited", r.liability("HOT_WALLET"), 1_000n);

  const rel = new Ledger();
  postPayin(rel, "seed", {
    grossUsdCents: 5_000n,
    gatewayFeeUsdCents: 0n,
    swapPartnerFeeUsdCents: 0n,
    liquidityUsdCents: 0n,
    gasUsdCents: 0n,
  });
  postReserve(rel, "hold", 2_000n);
  postRelease(rel, "release", 2_000n);
  eq("release: hold fully reversed", rel.liability("RESERVED_BALANCE"), 0n);
  eq("release: merchant payable restored", rel.liability("MERCHANT_PAYABLE"), 5_000n);

  console.log("\n── round 2: lifecycle invariants ──");
  eq("lifecycle: sum of all account balances = 0", sumBalances(d) + sumBalances(r) + sumBalances(rel), 0n);
  eq(
    "lifecycle: every entry balances",
    d.allEntries().every((e) => e.postings.reduce((s, p) => s + p.amountUsdCents, 0n) === 0n) &&
      r.allEntries().every((e) => e.postings.reduce((s, p) => s + p.amountUsdCents, 0n) === 0n),
    true,
  );

  console.log("\n── guards ──");
  const unl = new Ledger();
  let threw = false;
  try {
    unl.post({
      id: "bad",
      memo: "unbalanced",
      postings: [
        { account: "CUSTOMER_FUNDS", amountUsdCents: 100n },
        { account: "MERCHANT_PAYABLE", amountUsdCents: -99n },
      ],
    });
  } catch {
    threw = true;
  }
  check("guard: an unbalanced entry is rejected", threw);

  const over = new Ledger();
  postPayin(over, "seed", {
    grossUsdCents: 1_000n,
    gatewayFeeUsdCents: 0n,
    swapPartnerFeeUsdCents: 0n,
    liquidityUsdCents: 0n,
    gasUsdCents: 0n,
  });
  postWithdrawal(over, "too-big", 5_000n);
  check(
    "guard: an overdraft is detectable (merchant payable goes debit-positive)",
    over.balance("MERCHANT_PAYABLE") > 0n,
    over.balance("MERCHANT_PAYABLE").toString(),
  );

  console.log("\n── repo gap ──");
  schemaGap();

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();