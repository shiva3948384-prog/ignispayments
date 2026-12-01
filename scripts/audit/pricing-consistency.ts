// AUDIT — Round 3 pricing + F-16 fallback validation (hermetic).
//
//   npx tsx scripts/audit/pricing-consistency.ts
//
// Proves the isolated reference app uses ONE selected policy, that the ₹10
// payout fee has no $0.12 fallback, that overrides require explicit
// authorisation, and that the known live legacy values are still present (so
// they are not silently claimed as fixed).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  computeFeeBreakdown,
  FREE_MONTHLY_CAP_INR_PAISE,
  GATEWAY_BPS,
  PAYOUT_FLAT_FEE_INR_PAISE,
  SWAP_PARTNER_BPS,
  inrPaiseToUsdCents,
  type FeeEngineDeps,
} from "../../src/lib/fee/feeEngine";
import {
  PAYOUT_FLAT_FEE_INR_PAISE as SIM_PAYOUT_FLAT,
  PRO_MONTHLY_FEE_INR_PAISE,
  PRO_MONTHLY_FEE_PROVISIONAL,
  SWAP_PARTNER_BPS as SIM_SWAP_BPS,
  TAX_POLICY,
  payoutFee,
  payoutFlatUsdCents,
  payinFee,
  swapFee,
  withdrawalFee,
} from "../../src/lib/audit/simulationPolicy";
import { PAYOUT_FLAT_FEE_INR_PAISE as PAYOUTS_FLAT } from "../../src/lib/payouts/fees";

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
function throws(label: string, fn: () => unknown): void {
  try {
    fn();
    check(label, false, "did not throw");
  } catch {
    check(label, true);
  }
}

const FX80 = 80_000_000n;
const FX83 = 83_000_000n;
const FX90 = 90_000_000n;

const deps: FeeEngineDeps = {
  gas: {
    async estimateUsdCents() {
      return 4n;
    },
  },
  volume: {
    async monthlyPayinVolumeInrPaise() {
      return 0n;
    },
  },
};

async function main(): Promise<void> {
  console.log("\n==== selected policy constants ====");
  eq("Free monthly cap ₹5,00,000", FREE_MONTHLY_CAP_INR_PAISE, 50_000_000n);
  eq("gateway 0.30%", GATEWAY_BPS, 30n);
  eq("swap partner 0.30%", SWAP_PARTNER_BPS, 30n);
  eq("simulation swap == engine swap", SIM_SWAP_BPS, SWAP_PARTNER_BPS);
  eq("payout flat ₹10", PAYOUT_FLAT_FEE_INR_PAISE, 1_000n);
  eq("simulation payout flat == engine", SIM_PAYOUT_FLAT, PAYOUT_FLAT_FEE_INR_PAISE);
  eq("payouts module flat == engine", PAYOUTS_FLAT, PAYOUT_FLAT_FEE_INR_PAISE);
  eq("Pro monthly ₹699", PRO_MONTHLY_FEE_INR_PAISE, 69_900n);
  eq("Pro ₹699 marked provisional", PRO_MONTHLY_FEE_PROVISIONAL, true);
  eq("GST unverified", TAX_POLICY.gst, "TAX_POLICY_UNVERIFIED");
  eq("TDS unverified", TAX_POLICY.tds, "TAX_POLICY_UNVERIFIED");
  eq("VAT unverified", TAX_POLICY.vat, "TAX_POLICY_UNVERIFIED");

  console.log("\n==== Free monthly boundary ====");
  const under = payinFee({ plan: "FREE", grossUsdCents: 100n, usedInrPaise: FREE_MONTHLY_CAP_INR_PAISE - 8_000n, fxMicro: FX80 });
  eq("volume under the cap is free", under.gatewayInrPaise, 0n);
  const exactly = payinFee({ plan: "FREE", grossUsdCents: 100n, usedInrPaise: FREE_MONTHLY_CAP_INR_PAISE - 8_000n, fxMicro: FX80 });
  eq("invoice that lands exactly on the cap is free", exactly.gatewayUsdCents, 0n);
  const onePaiseOver = payinFee({ plan: "FREE", grossUsdCents: 1n, usedInrPaise: FREE_MONTHLY_CAP_INR_PAISE, fxMicro: 1_000_000n });
  eq("0.30% applies only to the excess", onePaiseOver.chargeableInrPaise, 1n);
  eq("one excess paise costs one paise (ceil)", onePaiseOver.gatewayInrPaise, 1n);
  const pro = payinFee({ plan: "PRO", grossUsdCents: 10_000n, usedInrPaise: 0n, fxMicro: FX80 });
  eq("Pro charges 0.30% on the whole amount", pro.gatewayInrPaise, 2_400n);

  console.log("\n==== swap and withdrawal ====");
  const sw = swapFee(10_000n);
  eq("swap partner fee 0.30%", sw.partnerUsdCents, 30n);
  eq("no gateway fee on swap (no double charge)", sw.gatewayUsdCents, 0n);
  eq("swap total is one 0.30% mechanism", sw.totalVariableUsdCents, 30n);
  const wd = withdrawalFee(10_000n);
  eq("withdrawal commission 0 bps", Number(wd.commissionBps), 0);
  eq("withdrawal fee 0", wd.feeMinor, 0n);
  eq("withdrawal net equals gross", wd.netMinor, 10_000n);

  console.log("\n==== ₹10 payout fee: quote-time FX, round up ====");
  eq("₹10 at ₹80/USD -> 13¢", payoutFlatUsdCents(FX80), 13n);
  eq("₹10 at ₹83/USD -> 13¢", payoutFlatUsdCents(FX83), 13n);
  eq("₹10 at ₹90/USD -> 12¢", payoutFlatUsdCents(FX90), 12n);
  eq("₹10 at ₹100/USD -> 10¢", payoutFlatUsdCents(100_000_000n), 10n);
  throws("zero FX rejected", () => payoutFlatUsdCents(0n));
  throws("negative FX rejected", () => payoutFlatUsdCents(-1n));
  eq("INR flat fee is invariant at 3 recipients", payoutFee({ principalUsdCents: 1_000n, recipients: 3, gasUsdCentsPerRecipient: 1n, fxMicro: FX80 }).flatInrPaise, 3_000n);
  eq("USD flat fee at 83 for 3 recipients", payoutFee({ principalUsdCents: 1_000n, recipients: 3, gasUsdCentsPerRecipient: 1n, fxMicro: FX83 }).flatUsdCents, 39n);
  const cross = payoutFee({ principalUsdCents: 10_000n, recipients: 2, gasUsdCentsPerRecipient: 1n, fxMicro: FX80, crossCurrency: true, liquidityUsdCents: 5n });
  eq("cross-currency swap fee charged once", cross.swapPartnerUsdCents, 30n);
  eq("liquidity is separate and itemised", cross.liquidityUsdCents, 5n);

  console.log("\n==== F-16: no $0.12 fallback in the engine ====");
  const noFx = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYOUT",
      grossUsdCents: 10_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 3,
      usdToInrMicro: 0n,
    },
    deps,
  );
  check("missing FX invalidates the quote", noFx.errors.includes("INVALID_FX_RATE"));
  check("missing FX marks the payout fee unpriceable", noFx.errors.includes("PAYOUT_FLAT_FX_REQUIRED"));
  eq("no silent 12¢ per recipient fallback", noFx.totals.payoutFlatFee.minor, "0");

  const negativeFx = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYOUT",
      grossUsdCents: 10_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 1,
      usdToInrMicro: -80_000_000n,
    },
    deps,
  );
  check("negative FX invalidates the quote", negativeFx.errors.includes("INVALID_FX_RATE"));

  const unauthorized = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYOUT",
      grossUsdCents: 10_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 1,
      usdToInrMicro: FX80,
      payoutFlatFeeUsdCents: 1n,
    },
    deps,
  );
  check("unauthorised override rejected", unauthorized.errors.includes("PAYOUT_FLAT_OVERRIDE_NOT_AUTHORIZED"));
  eq("rejected override does not change the fee", unauthorized.totals.payoutFlatFee.minor, "0");

  const authorized = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYOUT",
      grossUsdCents: 10_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 2,
      usdToInrMicro: FX80,
      payoutFlatFeeUsdCents: 1n,
      allowPayoutFlatOverride: true,
    },
    deps,
  );
  eq("authorised override is applied", authorized.totals.payoutFlatFee.minor, "2");

  for (const recipients of [1, 10, 100, 500]) {
    const dto = await computeFeeBreakdown(
      {
        merchantId: "m1",
        plan: "FREE",
        intent: "PAYOUT",
        grossUsdCents: 100_000n,
        chain: "bsc",
        fromAsset: "USDT.BEP20",
        recipients,
        usdToInrMicro: FX80,
      },
      deps,
    );
    eq(`${recipients} recipients: flat fee is 13¢ each`, dto.totals.payoutFlatFee.minor, String(13 * recipients));
  }

  const validFx = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYOUT",
      grossUsdCents: 10_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 1,
      usdToInrMicro: FX80,
    },
    deps,
  );
  eq("valid FX produces a valid quote", validFx.valid, true);
  eq("valid quote charges 13¢", validFx.totals.payoutFlatFee.minor, "13");

  console.log("\n==== source scan: live legacy values still present ====");
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
  const settlement = read("src/lib/settlement.ts");
  const pricing = read("src/lib/pricing.ts");
  const feeEngine = read("src/lib/fee/feeEngine.ts");
  const payoutsFees = read("src/lib/payouts/fees.ts");

  check("live 5% withdrawal commission still present", /COMMISSION_BPS\s*=\s*500n/.test(settlement));
  check("live email allowlist exemption still present", /ZERO_COMMISSION_EMAILS/.test(settlement));
  check("live 0.50% swap fee still present", /DEFAULT_SWAP_FEE_BPS\s*=\s*50\b/.test(settlement));
  check("live fixed $0.01 gas still present", /FIXED_GAS_USD\s*=\s*0\.01\b/.test(pricing));

  const payoutConstantUses = (feeEngine.match(/PAYOUT_FLAT_FEE_USD_CENTS/g) ?? []).length;
  check("no arithmetic use of the legacy 12¢ constant", !/:\s*PAYOUT_FLAT_FEE_USD_CENTS/.test(feeEngine) && !/\?\?\s*PAYOUT_FLAT_FEE_USD_CENTS/.test(feeEngine));
  eq("legacy 12¢ constant appears only in its deprecated declaration", payoutConstantUses, 1);
  check("payout estimate uses the INR source of truth", /PAYOUT_FLAT_FEE_INR_PAISE/.test(payoutsFees));
  const payoutsCode = payoutsFees
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  check("payout estimate has no hardcoded $0.12 charge", !/0\.12/.test(payoutsCode));

  console.log("\n==== legacy conflict registry ====");
  const { LEGACY_CONFLICTS } = await import("../../src/lib/audit/simulationPolicy");
  eq("five legacy conflicts catalogued", LEGACY_CONFLICTS.length, 5);
  check(
    "every legacy conflict names a source",
    LEGACY_CONFLICTS.every((c) => c.source.length > 0),
  );

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("FATAL", err);
  process.exit(1);
});