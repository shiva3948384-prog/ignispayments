// Fee & transparency engine + provider adapter unit tests (hermetic: no
// network, no database, no funds).
//
//   npx tsx scripts/fee-engine-test.ts   (or: npm run fee-test)
//
// Everything is injected: the gas oracle, the swap provider, the volume reader
// and the HTTP client are all fakes, so the money math and the route selection
// are fully deterministic.

import {
  computeFeeBreakdown,
  sumLineItems,
  applyBps,
  ceilDiv,
  usdCentsToInrPaise,
  inrPaiseToUsdCents,
  FREE_MONTHLY_CAP_INR_PAISE,
  GATEWAY_BPS,
  SWAP_PARTNER_BPS,
  PAYOUT_FLAT_FEE_USD_CENTS,
  type FeeEngineDeps,
  type SwapQuoteResult,
  type TxKind,
} from "../src/lib/fee/feeEngine";
import {
  ConfigurableGasOracle,
  OneInchSwapProvider,
  JupiterSwapProvider,
  ChangeNowSwapProvider,
  SwapRouterProvider,
  routeFor,
  createVolumeReader,
  monthPeriod,
  valueUsdCents,
  usdCentsToAssetUnits,
  DEFAULT_TICKER_MAP,
  tickerFromMap,
  type JsonHttp,
  type PriceOracle,
  type SwapAdapterDeps,
  type AssetLocation,
} from "../src/lib/fee/providers";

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
  const show = (v: unknown): string =>
    JSON.stringify(v, (_k, val) => (typeof val === "bigint" ? val.toString() : val));
  check(label, got === want, `got ${show(got)} want ${show(want)}`);
}

/** FX: 1 USD = 83 INR. */
const FX = 83_000_000n;

function gasOracle(map: Partial<Record<TxKind, bigint>>) {
  return {
    async estimateUsdCents(_chain: string, kind: TxKind): Promise<bigint> {
      return map[kind] ?? 0n;
    },
  };
}

function volumeReader(paise: bigint) {
  return {
    async monthlyPayinVolumeInrPaise(): Promise<bigint> {
      return paise;
    },
  };
}

function deps(args: {
  gas: Partial<Record<TxKind, bigint>>;
  volume?: bigint;
  swap?: FeeEngineDeps["swap"];
}): FeeEngineDeps {
  return {
    gas: gasOracle(args.gas),
    volume: volumeReader(args.volume ?? 0n),
    swap: args.swap,
  };
}

const fakeSwap = (r: Partial<SwapQuoteResult> = {}): FeeEngineDeps["swap"] => ({
  async quote(): Promise<SwapQuoteResult> {
    return {
      provider: "fake-dex",
      quoteId: "q1",
      liquidityFeeUsdCents: 25n,
      priceImpactBps: 30n,
      networkGasUsdCents: 7n,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      ...r,
    };
  },
});

/* ============================ pure math helpers ========================== */

function testMath(): void {
  eq("ceilDiv rounds up", ceilDiv(7n, 3n), 3n);
  eq("ceilDiv exact", ceilDiv(9n, 3n), 3n);
  eq("ceilDiv zero numerator", ceilDiv(0n, 3n), 0n);
  eq("applyBps rounds a sub-cent fee up", applyBps(1n, GATEWAY_BPS), 1n);
  eq("applyBps 0.999 cent rounds up", applyBps(333n, GATEWAY_BPS), 1n);
  eq("applyBps exact", applyBps(10000n, GATEWAY_BPS), 30n);
  eq("usd->inr paise", usdCentsToInrPaise(10000n, FX), 830_000n);
  eq("inr paise->usd cents (rounds up)", inrPaiseToUsdCents(830_000n, FX), 10000n);
  eq("inr paise->usd cents ceil", inrPaiseToUsdCents(2489n, FX), 30n);
  eq("cap constant is ₹5,00,000", FREE_MONTHLY_CAP_INR_PAISE, 50_000_000n);
}

/* =========================== fee engine cases =========================== */

async function testFreeWithinCap(): Promise<void> {
  const dto = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYIN",
      grossUsdCents: 10000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      usdToInrMicro: FX,
      now: new Date("2026-11-01T00:00:00Z"),
    },
    deps({ gas: { PAYIN: 5n }, volume: 0n }),
  );
  eq("free within cap: valid", dto.valid, true);
  eq("free within cap: gateway fee is zero", dto.totals.gatewayFee.minor, "0");
  eq("free within cap: gas itemised", dto.totals.networkGasFee.minor, "5");
  eq("free within cap: total fees = gas only", dto.totals.totalFees.minor, "5");
  eq("free within cap: net = gross - gas", dto.totals.netMerchantAmount.minor, "9995");
  eq("free within cap: remaining allowance", dto.volume.remainingFreeInr.minor, "50000000");
  eq("free within cap: line items sum to total", sumLineItems(dto), 5n);
}

async function testFreeCrossingCap(): Promise<void> {
  // ₹4,99,995 already used this month -> only ~₹5 of free allowance left.
  const dto = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYIN",
      grossUsdCents: 10000n, // ₹8,300 invoice
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      usdToInrMicro: FX,
    },
    deps({ gas: { PAYIN: 0n }, volume: 49_999_500n }),
  );
  eq("cap crossed: remaining allowance is ₹5", dto.volume.remainingFreeInr.minor, "500");
  eq("cap crossed: only the excess is chargeable", dto.volume.chargeableInr.minor, "829500");
  eq("cap crossed: 0.30% on excess only", dto.totals.gatewayFee.minor, "30");
  eq("cap crossed: still valid", dto.valid, true);
  eq("cap crossed: line items sum to total", sumLineItems(dto), 30n);
}

async function testPro(): Promise<void> {
  const dto = await computeFeeBreakdown(
    {
      merchantId: "m2",
      plan: "PRO",
      intent: "PAYIN",
      grossUsdCents: 10000n,
      chain: "polygon",
      fromAsset: "USDT.BEP20",
      usdToInrMicro: FX,
    },
    deps({ gas: { PAYIN: 3n } }),
  );
  eq("pro: flat 0.30% gateway fee", dto.totals.gatewayFee.minor, "30");
  eq("pro: total fees = gateway + gas", dto.totals.totalFees.minor, "33");
  eq("pro: net = gross - gateway - gas", dto.totals.netMerchantAmount.minor, "9967");
}

async function testSwap(): Promise<void> {
  const dto = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "SWAP",
      grossUsdCents: 10000n,
      chain: "polygon",
      fromAsset: "POL",
      toAsset: "USDC.ERC20",
      usdToInrMicro: FX,
    },
    deps({ gas: { SWAP: 999n }, volume: 0n, swap: fakeSwap() }),
  );
  eq("swap: liquidity is its own line", dto.totals.thirdPartyLiquidityFee.minor, "25");
  eq("swap: 0.30% swap-partner fee", dto.totals.swapPartnerFee.minor, "30");
  eq("swap: provider gas overrides the oracle", dto.totals.networkGasFee.minor, "7");
  eq("swap: gateway fee is zero (within cap)", dto.totals.gatewayFee.minor, "0");
  eq("swap: total = 25 + 30 + 7", dto.totals.totalFees.minor, "62");
  eq("swap: net = gross - 62", dto.totals.netMerchantAmount.minor, "9938");
  eq("swap: direction is CREDIT", dto.direction, "CREDIT");
  eq("swap: source names the provider", dto.sources.swapProvider, "fake-dex");
  eq("swap: quote id is carried", dto.sources.swapQuoteId, "q1");
  eq("swap: line items sum to total", sumLineItems(dto), 62n);
}

async function testPayout(): Promise<void> {
  const dto = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "PRO",
      intent: "PAYOUT",
      grossUsdCents: 10000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 3,
      usdToInrMicro: FX,
    },
    deps({ gas: { PAYOUT: 4n } }),
  );
  // ₹10 at ₹83/USD = 12.05¢ -> 13¢ (rounded up), NOT a flat $0.12 (F-16).
  eq("payout: flat fee 13¢ × 3 recipients (₹10 @ ₹83/USD)", dto.totals.payoutFlatFee.minor, "39");
  eq("payout: gas × 3 recipients", dto.totals.networkGasFee.minor, "12");
  eq("payout: no gateway fee on payouts", dto.totals.gatewayFee.minor, "0");
  eq("payout: total = 39 + 12", dto.totals.totalFees.minor, "51");
  eq("payout: direction is DEBIT", dto.direction, "DEBIT");
  eq("payout: recipients get the gross", dto.totals.netMerchantAmount.minor, "10000");
  eq("payout: merchant debit = gross + fees", dto.totals.merchantTotalDebit?.minor, "10051");
  eq("payout: line items sum to total", sumLineItems(dto), 51n);

  // FX sensitivity: the INR fee is invariant, only its USD representation moves.
  const cheap = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "PRO",
      intent: "PAYOUT",
      grossUsdCents: 10000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 1,
      usdToInrMicro: 90_000_000n, // ₹90/USD -> ₹10 = 11.1¢ -> 12¢
    },
    deps({ gas: { PAYOUT: 4n } }),
  );
  eq("payout: ₹10 at ₹90/USD -> 12¢", cheap.totals.payoutFlatFee.minor, "12");
  const dear = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "PRO",
      intent: "PAYOUT",
      grossUsdCents: 10000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      recipients: 1,
      usdToInrMicro: 80_000_000n, // ₹80/USD -> ₹10 = 12.5¢ -> 13¢
    },
    deps({ gas: { PAYOUT: 4n } }),
  );
  eq("payout: ₹10 at ₹80/USD -> 13¢", dear.totals.payoutFlatFee.minor, "13");
}

async function testDynamicMinimum(): Promise<void> {
  const req = {
    merchantId: "m1",
    plan: "FREE" as const,
    intent: "PAYIN" as const,
    chain: "bsc",
    fromAsset: "USDT.BEP20",
    usdToInrMicro: FX,
  };
  const d = deps({ gas: { PAYIN: 100n }, volume: 0n });

  const below = await computeFeeBreakdown({ ...req, grossUsdCents: 200n }, d);
  eq("dust: flagged invalid", below.valid, false);
  eq("dust: minimum not applied", below.minimum.applied, false);
  eq("dust: gas safety floor = 3× gas", below.minimum.required.minor, "300");
  check("dust: warning present", below.warnings.includes("AMOUNT_BELOW_DYNAMIC_MINIMUM"));
  check("dust: reason set", below.minimum.reason === "AMOUNT_BELOW_DYNAMIC_MINIMUM");

  const atMin = await computeFeeBreakdown({ ...req, grossUsdCents: 300n }, d);
  eq("at minimum: valid", atMin.valid, true);
  eq("at minimum: applied", atMin.minimum.applied, true);
}

async function testErrorCases(): Promise<void> {
  const bad = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "SWAP",
      grossUsdCents: 10000n,
      chain: "polygon",
      fromAsset: "POL",
      usdToInrMicro: FX,
    },
    deps({ gas: { SWAP: 1n }, volume: 0n }),
  );
  eq("swap without toAsset is invalid", bad.valid, false);
  check("swap without provider reports the error", bad.errors.includes("SWAP_REQUIRES_TO_ASSET"));

  const zero = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYIN",
      grossUsdCents: 0n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      usdToInrMicro: FX,
    },
    deps({ gas: { PAYIN: 0n } }),
  );
  check("zero gross rejected", zero.errors.includes("GROSS_MUST_BE_POSITIVE"));

  const badFx = await computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "FREE",
      intent: "PAYIN",
      grossUsdCents: 10000n,
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      usdToInrMicro: 0n,
    },
    deps({ gas: { PAYIN: 0n } }),
  );
  check("invalid fx rate rejected", badFx.errors.includes("INVALID_FX_RATE"));
}

/* ============================ provider adapters ========================= */

function makePrices(map: Record<string, bigint>): PriceOracle {
  return {
    async usdCents(assetId: string): Promise<bigint> {
      const p = map[assetId];
      if (p === undefined) throw new Error(`no price for ${assetId}`);
      return p;
    },
  };
}

function adapterDeps(http: JsonHttp, prices: PriceOracle): SwapAdapterDeps {
  return {
    http,
    prices,
    ticker: (id) => tickerFromMap(DEFAULT_TICKER_MAP, id),
  };
}

async function testOneInch(): Promise<void> {
  const calls: string[] = [];
  const http: JsonHttp = async (url) => {
    calls.push(url);
    return { dstAmount: "99000000" } as never;
  };
  const provider = new OneInchSwapProvider(
    adapterDeps(http, makePrices({ "USDT.BEP20": 100n, "USDC.ERC20": 100n })),
    { chainIds: { bsc: 56 } },
  );
  const q = await provider.quote({
    merchantId: "m1",
    chain: "bsc",
    fromAsset: "USDT.BEP20",
    toAsset: "USDC.ERC20",
    amountUsdCents: 10000n,
  });
  eq("1inch: provider id", q.provider, "1inch");
  eq("1inch: liquidity = in - out", q.liquidityFeeUsdCents, 100n);
  eq("1inch: impact bps", q.priceImpactBps, 100n);
  check("1inch: calls the /quote endpoint", calls[0]?.includes("/56/quote"));
  check("1inch: sends the src amount in base units", calls[0]?.includes("amount=100000000000000000000"));
}

async function testJupiter(): Promise<void> {
  const http: JsonHttp = async () =>
    ({ outAmount: "99000000", priceImpactPct: "0.01" }) as never;
  const provider = new JupiterSwapProvider(
    adapterDeps(http, makePrices({ SOL: 20000n, "USDC.SOL": 100n })),
  );
  const q = await provider.quote({
    merchantId: "m1",
    chain: "solana",
    fromAsset: "SOL",
    toAsset: "USDC.SOL",
    amountUsdCents: 10000n,
  });
  eq("jupiter: provider id", q.provider, "jupiter");
  eq("jupiter: liquidity = in - out", q.liquidityFeeUsdCents, 100n);
  eq("jupiter: impact from priceImpactPct", q.priceImpactBps, 100n);
  eq("jupiter: solana gas priced live", q.networkGasUsdCents, 1n);
}

async function testChangeNow(): Promise<void> {
  const http: JsonHttp = async () =>
    ({ estimatedAmount: "98.5", transactionId: "cn-123" }) as never;
  const provider = new ChangeNowSwapProvider(
    adapterDeps(http, makePrices({ BTC: 5_000_000n, "USDT.TRC20": 100n })),
  );
  const q = await provider.quote({
    merchantId: "m1",
    chain: "bitcoin",
    fromAsset: "BTC",
    toAsset: "USDT.TRC20",
    amountUsdCents: 10000n,
  });
  eq("changenow: provider id", q.provider, "changenow");
  eq("changenow: liquidity = in - out", q.liquidityFeeUsdCents, 150n);
  eq("changenow: transaction id becomes quote id", q.quoteId, "cn-123");
}

function testRouting(): void {
  const locate = (id: string): AssetLocation => {
    if (id === "SOL" || id === "USDC.SOL") return { family: "solana", chain: "solana" };
    if (id === "USDT.BEP20") return { family: "evm", chain: "bsc" };
    if (id === "USDC.ERC20") return { family: "evm", chain: "ethereum" };
    return { family: "evm", chain: "bsc" };
  };
  eq(
    "route: same asset -> direct",
    routeFor({ intent: "PAYIN", fromAsset: "USDT.BEP20", toAsset: "USDT.BEP20", locate }),
    "DIRECT",
  );
  eq(
    "route: no target -> direct",
    routeFor({ intent: "PAYIN", fromAsset: "USDT.BEP20", locate }),
    "DIRECT",
  );
  eq(
    "route: same chain evm -> same-chain dex",
    routeFor({ intent: "SWAP", fromAsset: "USDT.BEP20", toAsset: "DAI.ERC20", locate }),
    "SAME_CHAIN_DEX",
  );
  eq(
    "route: solana -> same-chain dex",
    routeFor({ intent: "SWAP", fromAsset: "SOL", toAsset: "USDC.SOL", locate }),
    "SAME_CHAIN_DEX",
  );
  eq(
    "route: different chains -> cross-chain",
    routeFor({ intent: "SWAP", fromAsset: "USDT.BEP20", toAsset: "USDC.ERC20", locate }),
    "CROSS_CHAIN",
  );
  eq(
    "route: payout short-circuits",
    routeFor({ intent: "PAYOUT", fromAsset: "USDT.BEP20", locate }),
    "PAYOUT",
  );
}

async function testRouter(): Promise<void> {
  const stub = (name: string, seen: string[]) => ({
    async quote(): Promise<SwapQuoteResult> {
      seen.push(name);
      return {
        provider: name,
        quoteId: "q",
        liquidityFeeUsdCents: 0n,
        priceImpactBps: 0n,
        expiresAt: new Date().toISOString(),
      };
    },
  });
  const seen: string[] = [];
  const locate = (id: string): AssetLocation =>
    id.startsWith("USDC.SOL") || id === "SOL"
      ? { family: "solana", chain: "solana" }
      : id === "USDC.ERC20"
        ? { family: "evm", chain: "ethereum" }
        : { family: "evm", chain: "bsc" };
  const router = new SwapRouterProvider({
    locate,
    oneInch: stub("1inch", seen),
    jupiter: stub("jupiter", seen),
    changeNow: stub("changenow", seen),
  });

  await router.quote({
    merchantId: "m",
    chain: "bsc",
    fromAsset: "USDT.BEP20",
    toAsset: "DAI.ERC20",
    amountUsdCents: 100n,
  });
  await router.quote({
    merchantId: "m",
    chain: "solana",
    fromAsset: "SOL",
    toAsset: "USDC.SOL",
    amountUsdCents: 100n,
  });
  await router.quote({
    merchantId: "m",
    chain: "bsc",
    fromAsset: "USDT.BEP20",
    toAsset: "USDC.ERC20",
    amountUsdCents: 100n,
  });
  eq("router: dispatches in order", seen.join(","), "1inch,jupiter,changenow");
}

async function testGasOracle(): Promise<void> {
  const oracle = new ConfigurableGasOracle({
    chains: {
      bsc: { nativeAsset: "BNB", nativeDecimals: 18, baseUnits: { PAYIN: 65_000n, SWAP: 0n, PAYOUT: 0n } },
    },
    nativePriceUsdCents: async () => 60000n, // $600/BNB
    gasPriceRaw: async () => 3_000_000_000n, // 3 gwei
  });
  eq("gas oracle: rounds up", await oracle.estimateUsdCents("bsc", "PAYIN"), 12n);
  eq("gas oracle: unknown chain -> zero", await oracle.estimateUsdCents("dogechain", "PAYIN"), 0n);
}

async function testVolumeReader(): Promise<void> {
  eq("monthPeriod format", monthPeriod(new Date("2026-11-29T00:00:00Z")), "2026-11");
  const reader = createVolumeReader({
    async findUnique() {
      return { payinVolumeInrPaise: 12_345n };
    },
  });
  eq("volume reader: parses the row", await reader.monthlyPayinVolumeInrPaise("m1"), 12_345n);
  const empty = createVolumeReader({
    async findUnique() {
      return null;
    },
  });
  eq("volume reader: missing row = 0", await empty.monthlyPayinVolumeInrPaise("m1"), 0n);
  eq("volume helper: value of units", valueUsdCents(99000000n, 6, 100n), 9900n);
  eq("volume helper: units for usd", usdCentsToAssetUnits(10000n, 6, 100n), 100000000n);
}

async function main(): Promise<void> {
  testMath();
  await testFreeWithinCap();
  await testFreeCrossingCap();
  await testPro();
  await testSwap();
  await testPayout();
  await testDynamicMinimum();
  await testErrorCases();
  await testOneInch();
  await testJupiter();
  await testChangeNow();
  testRouting();
  await testRouter();
  await testGasOracle();
  await testVolumeReader();

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();
