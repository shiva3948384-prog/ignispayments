// Cross-chain 350+ swap routing service unit tests (hermetic: no network).
//
//   npx tsx scripts/swap-router-test.ts   (or: npm run swap-router-test)
//
// The ChangeNOW v2 and 1inch HTTP calls are injected fakes, so the route choice,
// amount parsing, decimal handling and — most importantly — the fee separation
// (networkGasFee / liquidityProviderFee / gatewayFee) are fully deterministic.

import {
  OneInchSwapApi,
  SwapRouterService,
  type SwapRouterDeps,
} from "../src/lib/swap/swapRouter.service";
import type { JsonHttp, JsonHttpInit } from "../src/lib/fee/providers";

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
async function expectThrow(label: string, fn: () => Promise<unknown>, contains: string): Promise<void> {
  try {
    await fn();
    check(label, false, "did not throw");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check(label, msg.includes(contains), `got "${msg}"`);
  }
}

/* =============================== fixtures =============================== */

const PRICES: Record<string, bigint> = {
  "USDT.BEP20": 100n,
  "USDT.ERC20": 100n,
  BTC: 6_000_000n,
  ETH: 300_000n,
  BNB: 30_000n,
  SOL: 15_000n,
};
const DECIMALS: Record<string, number> = {
  "USDT.BEP20": 6,
  "USDT.ERC20": 6,
  BNB: 18,
  ETH: 18,
  BTC: 8,
  SOL: 9,
};
const TICKER: Record<string, string> = {
  "USDT.BEP20": "usdtbsc",
  "USDT.ERC20": "usdterc20",
  BNB: "bnb",
  ETH: "eth",
  BTC: "btc",
  SOL: "sol",
};
const ADDR: Record<string, string> = {
  "USDT.BEP20": "0xUSDT_BSC",
  "USDT.ERC20": "0xUSDT_ETH",
  BNB: "0xEEEE_NATIVE",
};
const LOC: Record<string, { chain: string; family: string }> = {
  "USDT.BEP20": { chain: "bsc", family: "evm" },
  BNB: { chain: "bsc", family: "evm" },
  "USDT.ERC20": { chain: "ethereum", family: "evm" },
  ETH: { chain: "ethereum", family: "evm" },
  BTC: { chain: "bitcoin", family: "bitcoin" },
  SOL: { chain: "solana", family: "solana" },
};

function recorder(handler: (url: string, init?: JsonHttpInit) => unknown) {
  const calls: Array<{ url: string; init?: JsonHttpInit }> = [];
  const http: JsonHttp = (async (url: string, init?: JsonHttpInit) => {
    calls.push({ url, init });
    return handler(url, init);
  }) as JsonHttp;
  return { http, calls };
}

function deps(http: JsonHttp, over: Partial<SwapRouterDeps> = {}): SwapRouterDeps {
  return {
    http,
    prices: { async usdCents(id) { const p = PRICES[id]; if (p === undefined) throw new Error("no price"); return p; } },
    decimals: (id) => DECIMALS[id] ?? 18,
    ticker: (id) => TICKER[id] ?? id.toLowerCase(),
    address: (id) => ADDR[id] ?? `0x${id}`,
    locate: (id) => LOC[id] ?? { chain: "unknown", family: "unknown" },
    now: () => new Date("2026-11-29T12:00:00.000Z"),
    ...over,
  };
}

/* ================================= main ================================= */

async function main(): Promise<void> {
  /* --------------------------- listCurrencies --------------------------- */
  {
    const { http } = recorder((url) => {
      if (url.includes("/exchange/currencies")) {
        return [
          { ticker: "btc", name: "Bitcoin", network: "BTC", isFiat: false },
          { ticker: "usdterc20", name: "USDT", network: "ERC20", isFiat: false, tokenContract: "0xT" },
          { ticker: "usd", name: "US Dollar", network: "", isFiat: true, isAvailable: false },
        ];
      }
      throw new Error("unexpected " + url);
    });
    const svc = new SwapRouterService(deps(http));
    const list = await svc.listCurrencies();
    eq("currencies: count", list.length, 3);
    eq("currencies: ticker", list[0].ticker, "btc");
    eq("currencies: available defaults true", list[0].available, true);
    eq("currencies: contract parsed", list[1].contract, "0xT");
    eq("currencies: fiat flag", list[2].isFiat, true);
    eq("currencies: unavailable flag", list[2].available, false);
  }
  {
    // Accepts the { currencies: [...] } envelope too.
    const { http } = recorder(() => ({ currencies: [{ ticker: "eth", name: "Ether", network: "ETH" }] }));
    const list = await new SwapRouterService(deps(http)).listCurrencies();
    eq("currencies: envelope shape parsed", list.length, 1);
  }
  {
    // Sends the API key header when configured.
    const { http, calls } = recorder(() => []);
    await new SwapRouterService(deps(http), { changeNowApiKey: "cn_key" }).listCurrencies();
    eq("currencies: api key header sent", calls[0].init?.headers?.["x-changenow-api-key"], "cn_key");
  }

  /* ----------------------------- getMinAmount ---------------------------- */
  {
    const { http, calls } = recorder((url) => {
      if (url.includes("/exchange/min-amount")) return { minAmount: "1.5" };
      throw new Error("unexpected " + url);
    });
    const svc = new SwapRouterService(deps(http));
    const min = await svc.getMinAmount("USDT.BEP20", "BTC");
    eq("minAmount: value", min.minAmount, "1.5");
    check("minAmount: url has tickers + flow", calls[0].url.includes("fromCurrency=usdtbsc") && calls[0].url.includes("toCurrency=btc") && calls[0].url.includes("flow=standard"));
    // 1.5 USDT (6 decimals) at $1.00 -> 150 cents
    eq("minAmount: usd cents", min.minAmountUsdCents, 150n);
  }

  /* ------------------------- cross-chain quote --------------------------- */
  {
    const { http, calls } = recorder((url) => {
      if (url.includes("/exchange/estimated-amount")) {
        return {
          estimatedAmount: "0.0012",
          networkFee: "0.00002",
          rateId: "rate_1",
          validUntil: "2026-11-29T12:05:00.000Z",
        };
      }
      throw new Error("unexpected " + url);
    });
    const svc = new SwapRouterService(deps(http), { changeNowLinkId: "ignis_partner" });
    const r = await svc.quote({ fromAsset: "USDT.BEP20", toAsset: "BTC", amountUsdCents: 10_000n });

    eq("cross: route", r.route, "CROSS_CHAIN");
    eq("cross: provider", r.provider, "changenow");
    eq("cross: fromAmount units (100 USDT)", r.fromAmount, "100000000");
    eq("cross: toAmount units (0.0012 BTC)", r.toAmount, "120000");
    eq("cross: gross usd", r.fromAmountUsdCents, 10_000n);
    eq("cross: net usd ($72)", r.netUsdCents, 7200n);
    eq("cross: network gas line ($1.20)", r.networkGasFee.minor, "120");
    eq("cross: liquidity line ($26.80)", r.liquidityProviderFee.minor, "2680");
    eq("cross: gateway line ($0.30)", r.gatewayFee.minor, "30");
    eq("cross: provider cost = gas + liquidity", r.totalProviderCostUsdCents, 2800n);
    eq("cross: total fee = provider + gateway", r.totalFeeUsdCents, 2830n);
    eq("cross: total debit = gross + gateway", r.totalDebitUsdCents, 10_030n);
    eq("cross: partner commission (0.30%)", r.partnerCommissionUsdCents, 30n);
    eq("cross: line items sum to total fee", r.lineItems.reduce((s, l) => s + l.amountUsdCents, 0n), r.totalFeeUsdCents);
    eq("cross: 3 separated lines", r.lineItems.length, 3);
    eq("cross: networkGasFee currency", r.networkGasFee.currency, "USD");
    eq("cross: quote id from rateId", r.quoteId, "rate_1");
    eq("cross: expiresAt honors ttl", r.expiresAt, "2026-11-29T12:01:00.000Z");
    check("cross: linkId passed to ChangeNOW", calls[0].url.includes("linkId=ignis_partner"));
    check("cross: uses estimated-amount endpoint", calls[0].url.includes("/exchange/estimated-amount"));
  }
  {
    // No networkFee in the response -> gas line is zero, stays itemised.
    const { http } = recorder(() => ({ estimatedAmount: "0.0012" }));
    const r = await new SwapRouterService(deps(http)).quote({ fromAsset: "USDT.BEP20", toAsset: "BTC", amountUsdCents: 10_000n });
    eq("cross: missing networkFee -> gas 0", r.networkGasFee.minor, "0");
    eq("cross: liquidity absorbs missing gas", r.liquidityProviderFee.minor, "2800");
  }
  {
    // Warning message is surfaced, never swallowed.
    const { http } = recorder(() => ({ estimatedAmount: "0.0012", warningMessage: "Rate is floating" }));
    const r = await new SwapRouterService(deps(http)).quote({ fromAsset: "USDT.BEP20", toAsset: "BTC", amountUsdCents: 10_000n });
    eq("cross: warning surfaced", r.warning, "Rate is floating");
  }

  /* ------------------------- same-chain DEX quote ------------------------ */
  {
    const gasCalls: Array<bigint | undefined> = [];
    const { http, calls } = recorder((url) => {
      if (url.includes("/56/quote")) return { dstAmount: "330000000000000000", gas: 150000 };
      throw new Error("unexpected " + url);
    });
    const svc = new SwapRouterService(
      deps(http, {
        networkGasUsdCents: async (_chain, gasUnits) => {
          gasCalls.push(gasUnits);
          return 15n;
        },
      }),
    );
    const r = await svc.quote({ fromAsset: "USDT.BEP20", toAsset: "BNB", amountUsdCents: 10_000n });
    eq("dex: route", r.route, "SAME_CHAIN_DEX");
    eq("dex: provider", r.provider, "1inch");
    eq("dex: net usd ($99)", r.netUsdCents, 9900n);
    eq("dex: network gas line ($0.15)", r.networkGasFee.minor, "15");
    eq("dex: liquidity line ($0.85)", r.liquidityProviderFee.minor, "85");
    eq("dex: gateway line ($0.30)", r.gatewayFee.minor, "30");
    eq("dex: total fee $1.30", r.totalFeeUsdCents, 130n);
    eq("dex: gas oracle got provider gas units", gasCalls[0], 150000n);
    check("dex: uses bsc chain id 56", calls[0].url.includes("/56/quote"));
    check("dex: sends token addresses", calls[0].url.includes("src=0xUSDT_BSC"));
    check("dex: sends src amount in base units", calls[0].url.includes("amount=100000000"));
  }
  {
    // Solana same-chain is not EVM -> rides ChangeNOW (cross-chain here).
    const { http } = recorder(() => ({ estimatedAmount: "90" }));
    const r = await new SwapRouterService(deps(http)).quote({ fromAsset: "SOL", toAsset: "USDT.BEP20", amountUsdCents: 10_000n });
    eq("solana: routed cross-chain", r.route, "CROSS_CHAIN");
    eq("solana: net usd ($90)", r.netUsdCents, 9000n);
    eq("solana: liquidity $10", r.liquidityProviderFee.minor, "1000");
  }

  /* ---------------------------- pay-in orders ---------------------------- */
  {
    const { http, calls } = recorder((url, init) => {
      if (url.endsWith("/exchange") && init?.method === "POST") {
        return {
          id: "ord_1",
          payinAddress: "bc1payin",
          payoutAddress: "0xMERCHANT",
          amount: "100",
          status: "waiting",
        };
      }
      throw new Error("unexpected " + url);
    });
    const svc = new SwapRouterService(deps(http), { changeNowLinkId: "ignis_partner" });
    const order = await svc.createOrder({
      fromAsset: "USDT.BEP20",
      toAsset: "BTC",
      amountUsdCents: 10_000n,
      payoutAddress: "0xMERCHANT",
      refundAddress: "0xREFUND",
    });
    eq("order: id", order.id, "ord_1");
    eq("order: payinAddress", order.payinAddress, "bc1payin");
    eq("order: payoutAddress", order.payoutAddress, "0xMERCHANT");
    eq("order: status", order.status, "waiting");
    eq("order: provider", order.provider, "changenow");
    eq("order: refund address kept", order.refundAddress, "0xREFUND");
    const body = JSON.parse(calls[0].init?.body ?? "{}");
    eq("order: body fromCurrency", body.fromCurrency, "usdtbsc");
    eq("order: body toCurrency", body.toCurrency, "btc");
    eq("order: body fromAmount", body.fromAmount, "100000000");
    eq("order: body address", body.address, "0xMERCHANT");
    eq("order: body refundAddress", body.refundAddress, "0xREFUND");
    eq("order: body linkId", body.linkId, "ignis_partner");
    eq("order: content-type json", calls[0].init?.headers?.["content-type"], "application/json");
  }
  {
    const { http } = recorder((url) => {
      if (url.includes("/exchange/by-id")) {
        return { id: "ord_1", status: "finished", toAmount: "0.0012", payoutHash: "0xabc" };
      }
      throw new Error("unexpected " + url);
    });
    const st = await new SwapRouterService(deps(http)).orderStatus("ord_1");
    eq("status: status", st.status, "finished");
    eq("status: toAmount", st.toAmount, "0.0012");
    eq("status: txHash", st.txHash, "0xabc");
  }

  /* --------------------------- 1inch swap tx ----------------------------- */
  {
    const { http, calls } = recorder((url) => {
      if (url.includes("/56/swap")) {
        return { dstAmount: "330000000000000000", tx: { to: "0xROUTER", data: "0xdead", value: "0", gas: 180000 } };
      }
      throw new Error("unexpected " + url);
    });
    const svc = new SwapRouterService(deps(http));
    const tx = await svc.oneInchSwap({
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "BNB",
      amountUsdCents: 10_000n,
      from: "0xMERCHANT",
      slippage: 1,
    });
    eq("1inch swap: dstAmount", tx.dstAmount, "330000000000000000");
    eq("1inch swap: tx.to", tx.to, "0xROUTER");
    eq("1inch swap: tx.data", tx.data, "0xdead");
    eq("1inch swap: tx.gas", tx.gas, 180000);
    check("1inch swap: from + slippage in url", calls[0].url.includes("from=0xMERCHANT") && calls[0].url.includes("slippage=1"));
  }

  /* ------------------------------- errors -------------------------------- */
  await expectThrow("error: same asset rejected", () => new SwapRouterService(deps(() => ({}))).quote({ fromAsset: "BTC", toAsset: "BTC", amountUsdCents: 1n }), "SWAP_SAME_ASSET");
  await expectThrow(
    "error: 1inch unsupported chain",
    () => new SwapRouterService(deps(() => ({}))).oneInchSwap({ chain: "avalanche", fromAsset: "USDT.BEP20", toAsset: "BNB", amountUsdCents: 1n, from: "0x1" }),
    "unsupported chain",
  );

  /* --------------------------- OneInchSwapApi ---------------------------- */
  {
    const api = new OneInchSwapApi({ http: (async () => ({ dstAmount: "1", gas: 1 })) as JsonHttp });
    eq("api: chainId bsc", api.chainId("bsc"), 56);
    eq("api: chainId arbitrum", api.chainId("arbitrum"), 42161);
    eq("api: chainId base", api.chainId("base"), 8453);
    let threw = false;
    try {
      api.chainId("nope");
    } catch {
      threw = true;
    }
    check("api: unknown chain throws", threw);
  }
  await expectThrow(
    "api: malformed quote throws",
    () => new OneInchSwapApi({ http: (async () => ({})) as JsonHttp }).quote({ chain: "bsc", src: "0x1", dst: "0x2", amountWei: 1n }),
    "malformed quote",
  );
  await expectThrow(
    "api: malformed swap throws",
    () => new OneInchSwapApi({ http: (async () => ({ dstAmount: "1" })) as JsonHttp }).swap({ chain: "bsc", src: "0x1", dst: "0x2", amountWei: 1n, from: "0x3" }),
    "malformed swap",
  );
  {
    // Sends the bearer key when configured.
    const calls: JsonHttpInit[] = [];
    const api = new OneInchSwapApi({
      http: (async (_url: string, init?: JsonHttpInit) => {
        calls.push(init ?? {});
        return { dstAmount: "1" };
      }) as JsonHttp,
      apiKey: "1inch_key",
    });
    await api.quote({ chain: "bsc", src: "0x1", dst: "0x2", amountWei: 1n });
    eq("api: bearer key header", calls[0].headers?.Authorization, "Bearer 1inch_key");
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();
