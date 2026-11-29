// Pricing + withdrawal-commission unit tests (offline, no network, no funds).
//
//   npx tsx scripts/pricing-test.ts   (or: npm run pricing-test)
//
// Every network dependency (price feed, gas RPC, settings) is injected, so the
// quote math is fully deterministic.

import { findCurrency } from "../src/lib/currencies";
import { quotePayment, FIXED_GAS_USD } from "../src/lib/pricing";
import { COMMISSION_BPS, DEFAULT_SWAP_FEE_BPS, splitWithdrawal, commissionBpsForEmail } from "../src/lib/settlement";
import { parseUnits } from "../src/lib/units";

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
  check(label, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

const cur = (id: string) => {
  const c = findCurrency(id);
  if (!c) throw new Error(`test setup: unknown currency ${id}`);
  return c;
};

async function main(): Promise<void> {
  // ---- USDT-BEP20 (the settlement coin: gas only, no swap) ----------------
  const usdt = await quotePayment(
    cur("USDT.BEP20"),
    "100",
    { prices: {}, gasUsd: 0.3, swapFeeBps: 100 },
  );
  eq("USDT: base coin", usdt.baseCoin, "100.000000000000000000");
  eq("USDT: gas fee in coin (== usd)", usdt.gasFee, "0.300000000000000000");
  eq("USDT: settlement coin pays no swap fee", usdt.swapFee, "0.000000000000000000");
  eq(
    "USDT: total = base + gas",
    usdt.total,
    "100.300000000000000000",
  );

  // ---- A different stablecoin still pays the swap fee ----------------------
  const usdcSwap = await quotePayment(
    cur("USDC.ERC20"),
    "100",
    { prices: {}, gasUsd: 0, swapFeeBps: 100 },
  );
  eq("USDC: 1% swap fee applies", usdcSwap.swapFee, "1.000000");

  // ---- BTC at $50,000 ------------------------------------------------------
  const btc = await quotePayment(
    cur("BTC"),
    "100",
    { prices: { BTC: 50000 }, gasUsd: 2, swapFeeBps: 100 },
  );
  eq("BTC: base coin", btc.baseCoin, "0.00200000");
  eq("BTC: gas fee in coin", btc.gasFee, "0.00004000");
  eq("BTC: swap fee in coin", btc.swapFee, "0.00002000");
  eq("BTC: total", btc.total, "0.00206000");
  eq("BTC: total usd (approx)", btc.totalUsd, "103");

  // ---- Rounding is always UP, never short the merchant ---------------------
  const eth = await quotePayment(
    cur("ETH"),
    "10",
    { prices: { ETH: 3000 }, gasUsd: 0, swapFeeBps: 0 },
  );
  // 10/3000 = 0.0033333... -> must round up at 18 dp.
  check(
    "ETH: rounds up (never under-charges)",
    parseUnits(eth.baseCoin, 18) >= parseUnits("0.003333333333333333", 18),
    eth.baseCoin,
  );

  // ---- A stablecoin ignores a (missing) live price -------------------------
  const usdc = await quotePayment(
    cur("USDC.ERC20"),
    "25",
    { prices: {}, gasUsd: 1, swapFeeBps: 0 },
  );
  eq("USDC: stable pegged to 1", usdc.baseCoin, "25.000000");

  // ---- Unknown coin has no price -> throws ---------------------------------
  let threw = false;
  try {
    await quotePayment(cur("LINK.ERC20"), "10", { prices: {}, gasUsd: 0, swapFeeBps: 0 });
  } catch {
    threw = true;
  }
  check("LINK: throws when no price is available", threw);

  // ---- Defaults: flat $0.01 gas for all coins, 0.5% swap ------------------
  eq("flat gas is $0.01", FIXED_GAS_USD, 0.01);
  eq("default swap fee is 0.5% (50 bps)", DEFAULT_SWAP_FEE_BPS, 50);

  const btcDefaults = await quotePayment(cur("BTC"), "100", {
    prices: { BTC: 50000 },
    swapFeeBps: DEFAULT_SWAP_FEE_BPS,
  });
  eq("BTC default gas usd (flat)", btcDefaults.gasFeeUsd, "0.01");
  eq("BTC default swap usd (0.5% of 100)", btcDefaults.swapFeeUsd, "0.5");

  const usdtDefaults = await quotePayment(cur("USDT.BEP20"), "100", {
    prices: {},
    swapFeeBps: DEFAULT_SWAP_FEE_BPS,
  });
  eq("USDT-BEP20 default gas usd (flat)", usdtDefaults.gasFeeUsd, "0.01");
  eq("USDT-BEP20 settlement coin: no swap", usdtDefaults.swapFeeUsd, "0");

  // ---- Withdrawal commission: 5% -------------------------------------------
  eq("commission is 5%", Number(COMMISSION_BPS), 500);
  const w = splitWithdrawal("100");
  eq(
    "withdrawal gross",
    w.gross,
    "100.000000000000000000",
  );
  eq("withdrawal fee (5%)", w.fee, "5.000000000000000000");
  eq("withdrawal net", w.net, "95.000000000000000000");
  check(
    "withdrawal split is exact",
    parseUnits(w.fee, 18) + parseUnits(w.net, 18) === parseUnits(w.gross, 18),
    `${w.fee} + ${w.net} != ${w.gross}`,
  );

  // ---- Commission override: approved accounts pay 0% -----------------------
  eq(
    "approved merchant email is commission-free",
    commissionBpsForEmail("agarwalnaman240@gmail.com"),
    0,
  );
  eq(
    "approved email is case-insensitive",
    commissionBpsForEmail("  AgarwalNaman240@Gmail.com "),
    0,
  );
  eq(
    "other merchants keep 5%",
    commissionBpsForEmail("someone@example.com"),
    500,
  );
  eq("missing email keeps 5%", commissionBpsForEmail(null), 500);
  const free = splitWithdrawal("100", 18, 0);
  eq("zero-commission fee", free.fee, "0.000000000000000000");
  eq("zero-commission net is full amount", free.net, "100.000000000000000000");

  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});