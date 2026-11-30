// AUDIT — ChangeNOW / 1inch swap simulation (loopback HTTP, no real provider).
//
//   npx tsx scripts/audit/changenow-simulation.ts
//
// A local HTTP server impersonates the ChangeNOW v2 and 1inch v6 quote
// endpoints. Every request/response is recorded. No API key is real, no order is
// created, no funds move. Proves:
//   * the adapter's output is the raw provider amount;
//   * our 0.30% swap-partner fee is a SEPARATE line, never folded into the rate;
//   * a swap is never charged the 0.30% gateway fee as well (0.60% bug);
//   * quote expiry is carried through;
//   * provider errors invalidate the quote instead of under-quoting;
//   * cross-chain (ChangeNOW) vs same-chain (1inch) routing is deterministic.

import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

import {
  computeFeeBreakdown,
  sumLineItems,
  type FeeBreakdownDTO,
  type FeeEngineDeps,
  type SwapQuoteProvider,
} from "../../src/lib/fee/feeEngine";
import {
  ChangeNowSwapProvider,
  OneInchSwapProvider,
  routeFor,
  type JsonHttpInit,
  type SwapAdapterDeps,
} from "../../src/lib/fee/providers";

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

const FX80 = 80_000_000n;
const TICKERS: Record<string, string> = {
  "USDT.BEP20": "usdtbsc",
  "USDT.ERC20": "usdterc20",
  BTC: "btc",
  "DAI.ERC20": "dai",
  ETH: "eth",
  USDC: "usdc",
};
const PRICES: Record<string, bigint> = {
  "USDT.BEP20": 100n,
  "USDT.ERC20": 100n,
  "DAI.ERC20": 100n,
  BTC: 6_000_000n,
  ETH: 300_000n,
  USDC: 100n,
};

type Mode = "ok" | "http500" | "bad-amount";

interface Hit {
  url: string;
  headers: Record<string, string>;
}

const hits: Hit[] = [];
let mode: Mode = "ok";
let validUntil = "2026-11-30T00:02:00.000Z";

function startMockProvider(): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers[k.toLowerCase()] = v;
    }
    hits.push({ url: url.toString(), headers });

    if (mode === "http500") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "simulated upstream failure" }));
      return;
    }

    if (url.pathname === "/v2/exchange/estimated-amount") {
      const to = url.searchParams.get("toCurrency");
      // 99% of a $100 swap: the 1% is third-party liquidity, NOT our fee.
      const estimated = mode === "bad-amount" ? "not-a-number" : to === "btc" ? "0.00165" : to === "dai" ? "99000000000000000000" : "0";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          estimatedAmount: estimated,
          transactionId: "mock-cn-tx-1",
          validUntil,
        }),
      );
      return;
    }

    if (/^\/swap\/v6\.0\/\d+\/quote$/.test(url.pathname)) {
      // 99 DAI out of a $100 input.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ dstAmount: "99000000000000000000" }));
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () =>
        new Promise<void>((r) => {
          server.closeAllConnections?.();
          server.close(() => r());
        }),
      });
    });
  });
}

function nodeHttpGet<T>(url: string, init: JsonHttpInit = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const req = request(
      new URL(url),
      {
        method: init.method ?? "GET",
        headers: init.headers,
        timeout: init.timeoutMs ?? 8000,
        // No keep-alive: the harness must leave zero sockets behind on exit.
        agent: false,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => {
          body += c;
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            reject(new Error(`HTTP ${status} for ${url}`));
            return;
          }
          try {
            resolve(JSON.parse(body) as T);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout for ${url}`)));
    req.on("error", reject);
    if (init.body) req.write(init.body);
    req.end();
  });
}

function adapterDeps(base: string): SwapAdapterDeps {
  void base;
  return {
    http: nodeHttpGet,
    prices: {
      async usdCents(assetId: string) {
        const p = PRICES[assetId];
        if (!p) throw new Error(`no mock price for ${assetId}`);
        return p;
      },
    },
    ticker: (assetId: string) => {
      const t = TICKERS[assetId];
      if (!t) throw new Error(`no mock ticker for ${assetId}`);
      return t;
    },
    ttlSeconds: 60,
  };
}

function deps(gasCents: bigint, swap?: SwapQuoteProvider): FeeEngineDeps {
  return {
    gas: { async estimateUsdCents() { return gasCents; } },
    volume: { async monthlyPayinVolumeInrPaise() { return 0n; } },
    ...(swap ? { swap } : {}),
  };
}

async function quoteWith(
  base: string,
  provider: "changenow" | "1inch",
  req: { chain: string; fromAsset: string; toAsset: string },
): Promise<FeeBreakdownDTO> {
  const swap: SwapQuoteProvider =
    provider === "changenow"
      ? new ChangeNowSwapProvider(adapterDeps(base), {
          baseUrl: `${base}/v2`,
          apiKey: "mock-key",
          flow: "standard",
        })
      : new OneInchSwapProvider(adapterDeps(base), {
          baseUrl: `${base}/swap/v6.0`,
          apiKey: "mock-1inch-key",
        });
  return computeFeeBreakdown(
    {
      merchantId: "m1",
      plan: "PRO",
      intent: "SWAP",
      grossUsdCents: 10_000n,
      chain: req.chain,
      fromAsset: req.fromAsset,
      toAsset: req.toAsset,
      usdToInrMicro: FX80,
      now: new Date("2026-11-30T00:01:00.000Z"),
    },
    deps(0n, swap),
  );
}

async function main(): Promise<void> {
  const mock = await startMockProvider();
  try {
    console.log("\n── ChangeNOW cross-chain ──");
    const cn = await quoteWith(mock.base, "changenow", {
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "BTC",
    });
    eq("changenow: quote is valid", cn.valid, true);
    eq("changenow: provider recorded", cn.sources.swapProvider, "changenow");
    eq("changenow: provider quote id carried", cn.sources.swapQuoteId, "mock-cn-tx-1");
    eq("changenow: quote expiry = min(engine TTL, provider validUntil)", cn.expiresAt, "2026-11-30T00:02:00.000Z");
    eq("changenow: third-party liquidity = $1", cn.totals.thirdPartyLiquidityFee.minor, "100");
    eq("changenow: our swap-partner fee = 0.30% ($0.30)", cn.totals.swapPartnerFee.minor, "30");
    eq("changenow: no separate gas line (folded by provider)", cn.totals.networkGasFee.minor, "0");
    eq("changenow: gateway fee is zero on a swap", cn.totals.gatewayFee.minor, "0");
    eq("changenow: total fees = 100 + 30 (never 60 gateway too)", cn.totals.totalFees.minor, "130");
    eq("changenow: merchant net = 10,000 - 130", cn.totals.netMerchantAmount.minor, "9870");
    eq("changenow: line items sum to total", sumLineItems(cn), 130n);

    const hit = hits.find((h) => h.url.includes("/exchange/estimated-amount"));
    check("changenow: called the estimated-amount endpoint", hit !== undefined);
    if (hit) {
      const u = new URL(hit.url);
      eq("changenow: fromCurrency ticker", u.searchParams.get("fromCurrency"), "usdtbsc");
      eq("changenow: toCurrency ticker", u.searchParams.get("toCurrency"), "btc");
      eq("changenow: amount sent in base units (USDT.BEP20 has 18 dp)", u.searchParams.get("fromAmount"), "100000000000000000000");
      eq("changenow: standard flow", u.searchParams.get("flow"), "standard");
      eq("changenow: direct type", u.searchParams.get("type"), "direct");
      eq("changenow: api key header set", hit.headers["x-changenow-api-key"], "mock-key");
    }

    // The same symbol on another network must NOT be treated as direct.
    const routeLocate = (assetId: string) => ({
      family: assetId.split(".")[1] === "TRC20" ? "tron" : "evm",
      chain: assetId.split(".")[1] ?? assetId,
    });
    eq(
      "route: USDT.BEP20 -> USDT.TRC20 is cross-chain",
      routeFor({ intent: "SWAP", fromAsset: "USDT.BEP20", toAsset: "USDT.TRC20", locate: routeLocate }),
      "CROSS_CHAIN",
    );
    eq(
      "route: BTC -> ETH is cross-chain",
      routeFor({ intent: "SWAP", fromAsset: "BTC", toAsset: "ETH", locate: routeLocate }),
      "CROSS_CHAIN",
    );

    console.log("\n── quote expiry ──");
    validUntil = "2026-11-30T00:01:10.000Z";
    const short = await quoteWith(mock.base, "changenow", {
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "BTC",
    });
    eq("expiry: never outlives the provider quote", short.expiresAt, "2026-11-30T00:01:10.000Z");
    eq("expiry: a short-lived quote is still valid", short.valid, true);

    validUntil = "2026-11-30T00:00:59.000Z";
    const stale = await quoteWith(mock.base, "changenow", {
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "BTC",
    });
    eq("expiry: an already-stale provider quote is invalid", stale.valid, false);
    check("expiry: SWAP_QUOTE_EXPIRED surfaced", stale.errors.includes("SWAP_QUOTE_EXPIRED"));
    validUntil = "2026-11-30T00:02:00.000Z";

    console.log("\n── 1inch same-chain ──");
    const inch = await quoteWith(mock.base, "1inch", {
      chain: "ethereum",
      fromAsset: "USDT.ERC20",
      toAsset: "DAI.ERC20",
    });
    eq("1inch: quote is valid", inch.valid, true);
    eq("1inch: provider recorded", inch.sources.swapProvider, "1inch");
    eq("1inch: liquidity = $1", inch.totals.thirdPartyLiquidityFee.minor, "100");
    eq("1inch: partner = $0.30", inch.totals.swapPartnerFee.minor, "30");
    eq("1inch: total = 130", inch.totals.totalFees.minor, "130");
    eq("1inch: gateway = 0", inch.totals.gatewayFee.minor, "0");
    eq("1inch: line items sum", sumLineItems(inch), 130n);

    const ihit = hits.find((h) => /\/swap\/v6\.0\/\d+\/quote/.test(h.url));
    check("1inch: called the v6 quote endpoint", ihit !== undefined);
    if (ihit) {
      const u = new URL(ihit.url);
      eq("1inch: chain id in path", u.pathname, "/swap/v6.0/1/quote");
      eq("1inch: src ticker", u.searchParams.get("src"), "usdterc20");
      eq("1inch: dst ticker", u.searchParams.get("dst"), "dai");
      eq("1inch: amount in base units", u.searchParams.get("amount"), "100000000");
      eq("1inch: bearer auth", ihit.headers.authorization, "Bearer mock-1inch-key");
    }

    console.log("\n── provider failures ──");
    mode = "http500";
    const down = await quoteWith(mock.base, "changenow", {
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "BTC",
    });
    eq("failure: quote invalid", down.valid, false);
    check(
      "failure: SWAP_QUOTE_FAILED surfaced",
      down.errors.some((e) => e === "SWAP_QUOTE_FAILED"),
      JSON.stringify(down.errors),
    );
    eq("failure: no partner fee on an unpriceable swap", down.totals.swapPartnerFee.minor, "0");
    eq("failure: no liquidity charged", down.totals.thirdPartyLiquidityFee.minor, "0");

    mode = "bad-amount";
    const bad = await quoteWith(mock.base, "changenow", {
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "BTC",
    });
    eq("failure: malformed estimatedAmount invalid", bad.valid, false);
    check("failure: malformed amount surfaced", bad.errors.some((e) => e === "SWAP_QUOTE_FAILED"));

    mode = "ok";
    console.log("\n── no api key leak ──");
    const noKey = new ChangeNowSwapProvider(adapterDeps(mock.base), { baseUrl: `${mock.base}/v2` });
    await noKey.quote({
      merchantId: "m1",
      chain: "bsc",
      fromAsset: "USDT.BEP20",
      toAsset: "BTC",
      amountUsdCents: 10_000n,
    });
    const last = hits[hits.length - 1];
    check("key: no x-changenow-api-key header when unconfigured", last?.headers["x-changenow-api-key"] === undefined);
    check("key: no bearer header when unconfigured", last?.headers.authorization === undefined);
  } finally {
    await mock.close();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();