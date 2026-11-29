// Cancellation + refund accounting unit tests (offline, no network, no funds).
//
//   npx tsx scripts/features-test.ts   (or: npm run features-test)
//
// Only the pure decision helpers are exercised here; the database-writing paths
// are covered by the live/e2e scripts.

import { createHmac } from "node:crypto";

import type { Payment } from "@prisma/client";

import { canCancel, isZeroAmount } from "../src/lib/cancel";
import type { Currency } from "../src/lib/currencies";
import { refundableUnits } from "../src/lib/refunds";
import { parseUnits } from "../src/lib/units";
import { evaluatePayment } from "../src/lib/watcher/evaluate";
import type { BalanceReading } from "../src/lib/watcher/types";
import { signPayload, verifySignature } from "../src/lib/webhooks";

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
  const show = (v: unknown) =>
    JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
  check(label, got === want, `got ${show(got)} want ${show(want)}`);
}

console.log("isZeroAmount");
eq("empty string is zero", isZeroAmount(""), true);
eq("null is zero", isZeroAmount(null), true);
eq("undefined is zero", isZeroAmount(undefined), true);
eq("plain 0 is zero", isZeroAmount("0"), true);
eq("0.000000000000000000 is zero", isZeroAmount("0.000000000000000000"), true);
eq("1 wei is not zero", isZeroAmount("0.000000000000000001"), false);
eq("1.5 is not zero", isZeroAmount("1.5"), false);

console.log("canCancel");
eq("waiting + nothing paid -> allowed", canCancel("waiting", "0"), true);
eq("expired + nothing paid -> allowed", canCancel("expired", "0"), true);
eq("waiting + dust paid -> blocked", canCancel("waiting", "0.000000000000000001"), false);
eq("confirming -> blocked", canCancel("confirming", "0"), false);
eq("partially_paid -> blocked", canCancel("partially_paid", "0"), false);
eq("finished -> blocked", canCancel("finished", "0"), false);
eq("cancelled -> blocked (idempotent handled by route)", canCancel("cancelled", "0"), false);
eq("refunded -> blocked", canCancel("refunded", "0"), false);

console.log("refundableUnits");
const p = (netAmount: string, refundedAmount: string) =>
  ({ netAmount, refundedAmount }) as { netAmount: string; refundedAmount: string };
eq(
  "nothing refunded -> full net",
  refundableUnits(p("10.000000000000000000", "0")),
  parseUnits("10", 18),
);
eq(
  "partial refund deducted",
  refundableUnits(p("10.000000000000000000", "4.000000000000000000")),
  parseUnits("6", 18),
);
eq(
  "fully refunded -> 0",
  refundableUnits(p("5.000000000000000000", "5.000000000000000000")),
  0n,
);
eq(
  "over-refunded clamps to 0",
  refundableUnits(p("5.000000000000000000", "7.000000000000000000")),
  0n,
);
eq(
  "legacy zero default",
  refundableUnits(p("2.500000000000000000", "")),
  parseUnits("2.5", 18),
);

console.log("evaluatePayment status matrix");
{
  // Pure derivation: nothing here touches a chain or the DB. A 6-decimal token
  // with 12 required confirmations; 1.000000 requested.
  const cur = { decimals: 6, minConfirmations: 12 } as Currency;
  const now = Date.UTC(2026, 0, 1);
  const requested = "1.000000"; // the DB stores the HUMAN amount; parseUnits -> 1000000 base units

  const payment = (over: Partial<Record<string, unknown>> = {}) =>
    ({
      amount: requested,
      status: "waiting",
      confirmations: 0,
      amountReceived: "0.000000",
      txid: null,
      detectedHeight: null,
      expiresAt: new Date(now + 600_000),
      ...over,
    }) as unknown as Payment;

  const reading = (over: Partial<BalanceReading> = {}) =>
    ({ balance: 0n, txid: null, txHeight: null, ...over }) as BalanceReading;

  const ev = (p: Payment, r: BalanceReading) =>
    evaluatePayment({ payment: p, currency: cur, reading: r, tipHeight: 100, now });

  // No funds yet.
  eq("no funds, open -> waiting", ev(payment(), reading()).status, "waiting");
  eq(
    "no funds, past TTL -> expired",
    ev(payment({ expiresAt: new Date(now - 1) }), reading()).status,
    "expired",
  );

  // Exact amount, confirmation depth decides confirming vs finished.
  const exact = reading({ balance: 1000000n, txHeight: 100 });
  eq("exact, 1 conf -> confirming", ev(payment(), exact).status, "confirming");
  eq("exact, 1 conf reported", ev(payment(), exact).confirmations, 1);
  const deep = reading({ balance: 1000000n, txHeight: 88 }); // 100 - 88 + 1 = 13
  eq("exact, >=12 conf -> finished", ev(payment(), deep).status, "finished");

  // Mismatches.
  eq(
    "more than requested -> overpaid",
    ev(payment(), reading({ balance: 1000001n, txHeight: 100 })).status,
    "overpaid",
  );
  eq(
    "less, open -> partially_paid",
    ev(payment(), reading({ balance: 999999n, txHeight: 100 })).status,
    "partially_paid",
  );
  eq(
    "less, past TTL -> underpaid",
    ev(
      payment({ expiresAt: new Date(now - 1) }),
      reading({ balance: 999999n }),
    ).status,
    "underpaid",
  );

  // `changed` drives whether the tick persists + fires an IPN.
  eq(
    "changed=true when status moves",
    ev(payment(), exact).changed,
    true,
  );
  eq(
    "changed=false when state is identical",
    ev(
      payment({
        status: "confirming",
        confirmations: 1,
        amountReceived: "1.000000",
        detectedHeight: 100,
      }),
      exact,
    ).changed,
    false,
  );
}

console.log("webhook signature (HMAC-SHA256)");
{
  const secret = "whsec_test_123";
  const raw = JSON.stringify({
    event: "payment.finished",
    payment_id: "pay_x",
    amount: "1.5",
  });
  // Real cross-implementation check: the gateway's signer must agree with the
  // platform HMAC-SHA256 that every merchant already has (node:crypto).
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  const got = signPayload(secret, raw);
  check("signPayload matches node crypto HMAC-SHA256", got === expected, `got ${got} want ${expected}`);
  eq("signature is 64 hex chars (32 bytes)", got.length, 64);
  check("verifySignature accepts sha256=<hex>", verifySignature(secret, raw, `sha256=${expected}`), true);
  check("verifySignature accepts bare hex", verifySignature(secret, raw, expected), true);
  check("verifySignature rejects a changed body", !verifySignature(secret, `${raw} `, `sha256=${expected}`), "should be false");
  check("verifySignature rejects the wrong secret", !verifySignature("other-secret", raw, `sha256=${expected}`), "should be false");
  check("verifySignature rejects malformed hex", !verifySignature(secret, raw, "sha256=zz"), "should be false");
  check("verifySignature rejects an empty header", !verifySignature(secret, raw, ""), "should be false");
}

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);