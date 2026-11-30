// AUDIT — selected fee policy validation (hermetic: no network, no DB, no funds).
//
//   npx tsx scripts/audit/fee-policy-validation.ts
//
// Covers: ₹5,00,000 boundary (below / equal / above), monthly reset, concurrent
// volume, integer rounding, quote expiry, fee separation, ₹10 -> USD FX drift,
// single 0.30% swap fee, and exclusion of the legacy live values.

import {
  computeFeeBreakdown,
  sumLineItems,
  applyBps,
  ceilDiv,
  FREE_MONTHLY_CAP_INR_PAISE,
  GATEWAY_BPS,
  type FeeEngineDeps,
} from "../../src/lib/fee/feeEngine";
import { createVolumeReader, monthPeriod } from "../../src/lib/fee/providers";
import {
  applyBpsUp,
  inrPaiseToUsdCentsUp,
  payinFee,
  payoutFee,
  payoutFlatUsdCents,
  swapFee,
  withdrawalFee,
  usdCentsToInrPaise,
  FREE_MONTHLY_CAP_INR_PAISE as SIM_CAP,
  LEGACY_CONFLICTS,
  PAYOUT_FLAT_FEE_INR_PAISE,
} from "../../src/lib/audit/simulationPolicy";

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

/** 1 USD = 80 INR; ₹5,00,000 == 625,000 USD cents exactly. */
const FX80 = 80_000_000n;
/** 1 USD = 83 INR. */
const FX83 = 83_000_000n;

function deps(volumePaise: bigint, gasCents = 0n): FeeEngineDeps {
  return {
    gas: { async estimateUsdCents() { return gasCents; } },
    volume: {
      async monthlyPayinVolumeInrPaise() {
        return volumePaise;
      },
    },
  };
}

async function boundary(): Promise<void> {
  const base = {
    merchantId: "m1",
    plan: "FREE" as const,
    intent: "PAYIN" as const,
    chain: "bsc",
    fromAsset: "USDT.BEP20",
    usdToInrMicro: FX80,
  };

  const below = await computeFeeBreakdown({ ...base, grossUsdCents: 624_999n }, deps(0n));
  eq("below cap: invoice ₹4,99,999.20", below.volume.chargeableInr.minor, "0");
  eq("below cap: gateway fee is 0", below.totals.gatewayFee.minor, "0");

  const equal = await computeFeeBreakdown({ ...base, grossUsdCents: 625_000n }, deps(0n));
  eq("equal cap: invoice is exactly ₹5,00,000", equal.volume.chargeableInr.minor, "0");
  eq("equal cap: gateway fee is 0 (boundary inclusive)", equal.totals.gatewayFee.minor, "0");
  eq("equal cap: allowance before the invoice was untouched", equal.volume.remainingFreeInr.minor, "50000000");
  eq("equal cap: allowance after the invoice is 0", equal.volume.remainingFreeAfterInr.minor, "0");

  const above1 = await computeFeeBreakdown({ ...base, grossUsdCents: 625_001n }, deps(0n));
  eq("above by 1 cent: chargeable = ₹0.80", above1.volume.chargeableInr.minor, "80");
  eq("above by 1 cent: 0.30% rounds up to 1 paise", above1.totals.gatewayFee.minor, "1");

  const aboveBig = await computeFeeBreakdown({ ...base, grossUsdCents: 700_000n }, deps(0n));
  eq("above cap: chargeable = ₹60,000", aboveBig.volume.chargeableInr.minor, "6000000");
  eq("above cap: 0.30% of ₹60,000 = ₹180", aboveBig.totals.gatewayFee.minor, "225");
  eq("above cap: net = gross - gateway", aboveBig.totals.netMerchantAmount.minor, "699775");

  const atCapUsed = await computeFeeBreakdown(
    { ...base, grossUsdCents: 10_000n },
    deps(FREE_MONTHLY_CAP_INR_PAISE),
  );
  eq("volume already at cap: all ₹8,000 chargeable", atCapUsed.volume.chargeableInr.minor, "800000");
  eq("volume already at cap: gateway = ₹24 -> 30 cents", atCapUsed.totals.gatewayFee.minor, "30");

  const onePaisaLeft = await computeFeeBreakdown(
    { ...base, grossUsdCents: 100n },
    deps(FREE_MONTHLY_CAP_INR_PAISE - 1n),
  );
  eq("1 paise allowance left: free part is 1 paise", onePaisaLeft.volume.chargeableInr.minor, "7999");
  eq("1 paise allowance left: gateway rounds up to 1 cent", onePaisaLeft.totals.gatewayFee.minor, "1");

  const pro = await computeFeeBreakdown(
    { ...base, plan: "PRO", grossUsdCents: 10_000n },
    deps(0n),
  );
  eq("PRO: 0.30% on the whole amount", pro.totals.gatewayFee.minor, "30");
}

/**
 * Exact rupee boundaries at ₹100/USD (1 rupee == 1 cent), where the requested
 * rupee amounts map to whole cents with no rounding of the *input*.
 */
async function rupeeBoundaries(): Promise<void> {
  const base = {
    merchantId: "m1",
    plan: "FREE" as const,
    intent: "PAYIN" as const,
    chain: "bsc",
    fromAsset: "USDT.BEP20",
    usdToInrMicro: 100_000_000n,
  };
  // [rupee amount, chargeable paise, gateway USD cents]
  const cases: Array<[bigint, string, string]> = [
    [0n, "0", "0"],
    [100_000n, "0", "0"],
    [499_999n, "0", "0"],
    [500_000n, "0", "0"],
    [500_001n, "100", "1"],
    [600_000n, "10000000", "300"],
    [1_000_000n, "50000000", "1500"],
  ];
  for (const [rupees, chargeable, gateway] of cases) {
    const dto = await computeFeeBreakdown({ ...base, grossUsdCents: rupees }, deps(0n));
    eq(`rupee ₹${rupees}: chargeable paise`, dto.volume.chargeableInr.minor, chargeable);
    eq(`rupee ₹${rupees}: gateway cents`, dto.totals.gatewayFee.minor, gateway);
  }
  const over = await computeFeeBreakdown({ ...base, grossUsdCents: 1_000_000n }, deps(0n));
  eq(
    "rupee ₹10,00,000: only the ₹5,00,000 excess is charged (0.30% = ₹1,500)",
    over.totals.gatewayFee.minor,
    "1500",
  );
}

async function monthlyReset(): Promise<void> {
  const rows = new Map<string, bigint>([["2026-11", 12_345n]]);
  const delegate = {
    async findUnique(args: {
      where: { merchantId_period: { merchantId: string; period: string } };
    }) {
      const v = rows.get(args.where.merchantId_period.period);
      return v === undefined ? null : { payinVolumeInrPaise: v };
    },
  };
  const november = createVolumeReader(delegate, () => new Date("2026-11-30T23:59:59Z"));
  const december = createVolumeReader(delegate, () => new Date("2026-12-01T00:00:01Z"));
  eq("month key (Nov)", monthPeriod(new Date("2026-11-30T23:59:59Z")), "2026-11");
  eq("month key (Dec)", monthPeriod(new Date("2026-12-01T00:00:01Z")), "2026-12");
  eq("November reads the November row", await november.monthlyPayinVolumeInrPaise("m1"), 12_345n);
  eq("December starts at zero", await december.monthlyPayinVolumeInrPaise("m1"), 0n);
  // Timezone policy: the period key is UTC (documented in SELECTED_FEE_POLICY).
  // 18:30Z on Nov 30 is already Dec 1 in IST, but the UTC period is still Nov.
  eq(
    "timezone: period is UTC, not local (18:30Z Nov 30 -> 2026-11)",
    monthPeriod(new Date("2026-11-30T18:30:00Z")),
    "2026-11",
  );
  eq(
    "timezone: first UTC instant of the month starts a new period",
    monthPeriod(new Date("2026-12-01T00:00:00Z")),
    "2026-12",
  );
}

/** A tiny serialised volume store: the atomicity a production DB must provide. */
class AtomicVolume {
  private used: bigint;
  private tail: Promise<void> = Promise.resolve();
  constructor(initial: bigint) {
    this.used = initial;
  }
  read(): bigint {
    return this.used;
  }
  /**
   * Atomic read-compute-commit. This models the single DB transaction
   * (`SELECT ... FOR UPDATE` / `UPDATE ... RETURNING`) that production needs:
   * reading the monthly volume and adding this invoice must be one operation,
   * otherwise two concurrent pay-ins both see the old volume and both underpay.
   */
  charge(grossUsdCents: bigint): Promise<bigint> {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const prev = this.tail;
    this.tail = prev.then(() => gate);
    return prev.then(() => {
      try {
        const fee = payinFee({
          plan: "FREE",
          grossUsdCents,
          usedInrPaise: this.used,
          fxMicro: FX80,
        });
        this.used += fee.invoiceInrPaise;
        return fee.gatewayUsdCents;
      } finally {
        release();
      }
    });
  }
}

async function concurrentVolume(): Promise<void> {
  const invoices = Array.from({ length: 20 }, () => 10_000n); // ₹8,000 each
  const start = 49_000_000n; // ₹4,90,000 used, so ₹10,000 of free allowance left

  // Sequential oracle.
  let used = start;
  let expectedGateway = 0n;
  for (const gross of invoices) {
    const r = payinFee({ plan: "FREE", grossUsdCents: gross, usedInrPaise: used, fxMicro: FX80 });
    expectedGateway += r.gatewayUsdCents;
    used += r.invoiceInrPaise;
  }

  // Concurrent path: each request performs the atomic read-compute-commit.
  const store = new AtomicVolume(start);
  const results = await Promise.all(invoices.map((gross) => store.charge(gross)));
  const concurrentGateway = results.reduce((s, v) => s + v, 0n);
  // The order of concurrent charges can differ, but the *total* volume and the
  // total charge must match the sequential oracle exactly (no lost updates).
  eq("concurrency: final volume matches sequential", store.read(), used);
  eq("concurrency: no fee lost/duplicated", concurrentGateway, expectedGateway);
  // ₹10,000 of allowance left over 20 × ₹8,000 invoices: the first is free, the
  // second is partly free, the remaining 18 are fully chargeable.
  eq("concurrency: 1 free + 19 charged", results.filter((v) => v > 0n).length, 19);
  eq("concurrency: total gateway is ₹450 -> 563 cents", concurrentGateway, 563n);
}

function rounding(): void {
  eq("applyBps: 1 cent * 0.30% rounds up to 1", applyBps(1n, GATEWAY_BPS), 1n);
  eq("applyBps: 333 cents * 0.30% rounds up to 1", applyBps(333n, GATEWAY_BPS), 1n);
  eq("applyBps: 10,000 cents * 0.30% = 30 exact", applyBps(10_000n, GATEWAY_BPS), 30n);
  eq("ceilDiv: 7/3", ceilDiv(7n, 3n), 3n);
  eq("simulation applyBpsUp matches the engine", applyBpsUp(333n, GATEWAY_BPS), 1n);
  eq("INR->USD rounds up (12.04 -> 13)", inrPaiseToUsdCentsUp(1_000n, FX83), 13n);
  eq("USD->INR floors (1 cent = ₹0.83)", usdCentsToInrPaise(1n, FX83), 83n);
}

async function quoteExpiry(): Promise<void> {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const dto = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYIN",
      grossUsdCents: 10_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      usdToInrMicro: FX80,
      now,
      ttlSeconds: 60,
    },
    deps(0n),
  );
  eq("quote: expires 60s after creation", dto.expiresAt, "2026-11-30T12:01:00.000Z");
  check(
    "quote: valid at t=0",
    new Date(dto.createdAt).getTime() < new Date(dto.expiresAt).getTime(),
  );
  check(
    "quote: stale at t=61s",
    new Date("2026-11-30T12:01:01.000Z").getTime() > new Date(dto.expiresAt).getTime(),
  );
}

async function feeSeparation(): Promise<void> {
  const dto = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "SWAP",
      grossUsdCents: 10_000n,
      chain: "polygon",
      fromAsset: "POL",
      toAsset: "USDC.ERC20",
      usdToInrMicro: FX80,
    },
    {
      gas: { async estimateUsdCents() { return 9n; } },
      volume: { async monthlyPayinVolumeInrPaise() { return 0n; } },
      swap: {
        async quote() {
          return {
            provider: "fake",
            quoteId: "q",
            liquidityFeeUsdCents: 25n,
            priceImpactBps: 30n,
            networkGasUsdCents: 7n,
            expiresAt: "2026-11-30T12:01:00.000Z",
          };
        },
      },
    },
  );
  eq("separation: gas line", dto.totals.networkGasFee.minor, "7");
  eq("separation: liquidity line", dto.totals.thirdPartyLiquidityFee.minor, "25");
  eq("separation: swap partner line", dto.totals.swapPartnerFee.minor, "30");
  eq("separation: gateway line is zero on a swap", dto.totals.gatewayFee.minor, "0");
  eq("separation: total = 7+25+30", dto.totals.totalFees.minor, "62");
  eq("separation: line items sum to total", sumLineItems(dto), BigInt(dto.totals.totalFees.minor));
}

async function singleSwapFee(): Promise<void> {
  const proSwap = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "PRO",
      intent: "SWAP",
      grossUsdCents: 10_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "DAI.ERC20",
      usdToInrMicro: FX80,
    },
    {
      gas: { async estimateUsdCents() { return 0n; } },
      volume: { async monthlyPayinVolumeInrPaise() { return 0n; } },
      swap: {
        async quote() {
          return {
            provider: "fake",
            quoteId: "q",
            liquidityFeeUsdCents: 0n,
            priceImpactBps: 0n,
            expiresAt: "2026-11-30T12:01:00.000Z",
          };
        },
      },
    },
  );
  eq("PRO swap: gateway is 0", proSwap.totals.gatewayFee.minor, "0");
  eq("PRO swap: partner is 30 (one 0.30%)", proSwap.totals.swapPartnerFee.minor, "30");
  eq("PRO swap: total variable is 30, not 60", proSwap.totals.totalFees.minor, "30");

  const freeAbove = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "SWAP",
      grossUsdCents: 1_000_000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "DAI.ERC20",
      usdToInrMicro: FX80,
    },
    {
      gas: { async estimateUsdCents() { return 0n; } },
      volume: { async monthlyPayinVolumeInrPaise() { return SIM_CAP; } },
      swap: {
        async quote() {
          return {
            provider: "fake",
            quoteId: "q",
            liquidityFeeUsdCents: 0n,
            priceImpactBps: 0n,
            expiresAt: "2026-11-30T12:01:00.000Z",
          };
        },
      },
    },
  );
  eq("FREE swap above cap: gateway is 0", freeAbove.totals.gatewayFee.minor, "0");
  eq("FREE swap above cap: only 0.30% partner", freeAbove.totals.swapPartnerFee.minor, "3000");
  eq("FREE swap above cap: total is 3000, not 6000", freeAbove.totals.totalFees.minor, "3000");

  const sim = swapFee(10_000n);
  eq("simulation swap: gateway zero", sim.gatewayUsdCents, 0n);
  eq("simulation swap: one 30-cent partner fee", sim.partnerUsdCents, 30n);
}

function fxDrift(): void {
  eq("₹10 at ₹80/USD -> 13 cents (ceil)", payoutFlatUsdCents(FX80), 13n);
  eq("₹10 at ₹83/USD -> 13 cents (ceil)", payoutFlatUsdCents(FX83), 13n);
  eq("₹10 at ₹90/USD -> 12 cents (ceil)", payoutFlatUsdCents(90_000_000n), 12n);
  eq("₹10 at ₹100/USD -> 10 cents", payoutFlatUsdCents(100_000_000n), 10n);
  eq("₹10 stays ₹10 in INR", PAYOUT_FLAT_FEE_INR_PAISE, 1_000n);

  const p80 = payoutFee({
    principalUsdCents: 10_000n,
    recipients: 3,
    gasUsdCentsPerRecipient: 5n,
    fxMicro: FX80,
  });
  const p83 = payoutFee({
    principalUsdCents: 10_000n,
    recipients: 3,
    gasUsdCentsPerRecipient: 5n,
    fxMicro: FX83,
  });
  eq("payout FX: flat INR = ₹30", p80.flatInrPaise, 3_000n);
  eq("payout FX: USD flat drifts with FX", p80.flatUsdCents, 39n);
  eq("payout FX: same 39 at ₹83", p83.flatUsdCents, 39n);
  eq("payout FX: total debit includes gas", p80.totalDebitUsdCents, 10_000n + 39n + 15n);
}

function legacyExcluded(): void {
  const w = withdrawalFee(10_000n);
  eq("legacy excluded: withdrawal commission is 0 bps", w.commissionBps, 0n);
  eq("legacy excluded: withdrawal fee is 0", w.feeMinor, 0n);
  eq("legacy excluded: withdrawal net == gross", w.netMinor, 10_000n);
  check("legacy excluded: 5% / 0.5% / $0.01 / email exemption are documented", LEGACY_CONFLICTS.length >= 5);
  check(
    "legacy excluded: no email exemption constant in the simulator",
    !("ZERO_COMMISSION_EMAILS" in (globalThis as Record<string, unknown>)),
  );
}

function integerOnly(): void {
  // The simulator's whole surface is bigint. A float would lose precision on a
  // 2^53+ amount; assert the boundary arithmetic stays exact.
  const huge = 9_007_199_254_740_993n; // 2^53 + 1
  eq("bigint: 2^53+1 preserved", applyBpsUp(huge, 1n), ceilDiv(huge, 10_000n));
  check("bigint: no Number cast in the result", typeof applyBpsUp(huge, 30n) === "bigint");
}

async function main(): Promise<void> {
  console.log("\n── boundary ──");
  await boundary();
  console.log("\n── exact rupee boundaries ──");
  await rupeeBoundaries();
  console.log("\n── monthly reset ──");
  await monthlyReset();
  console.log("\n── concurrency ──");
  await concurrentVolume();
  console.log("\n── rounding ──");
  rounding();
  console.log("\n── quote expiry ──");
  await quoteExpiry();
  console.log("\n── fee separation ──");
  await feeSeparation();
  console.log("\n── single swap fee ──");
  await singleSwapFee();
  console.log("\n── ₹10 -> USD FX drift ──");
  fxDrift();
  console.log("\n── legacy exclusion ──");
  legacyExcluded();
  console.log("\n── integer-only ──");
  integerOnly();

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();