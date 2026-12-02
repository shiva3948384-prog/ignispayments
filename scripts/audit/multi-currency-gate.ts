// AUDIT — multi-currency acceptance gate (loopback HTTP, no real provider).
//
//   npx tsx scripts/audit/multi-currency-gate.ts
//
// Proves the gate is FAIL-CLOSED:
//   * flag off            -> zero acceptable assets, no network call;
//   * no provider key     -> zero acceptable assets, no network call;
//   * provider failure    -> zero acceptable assets, never a partial claim;
//   * active list only    -> fiat / maintenance / disabled / settlement excluded;
//   * positive minimum    -> only assets whose min-amount verified are accepted;
//   * advertisedLive      -> true ONLY when a live-verified asset exists.

import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

import type { JsonHttpInit } from "../../src/lib/fee/providers";
import {
  MultiCurrencyService,
  multiCurrencyConfigFromEnv,
  type MultiCurrencyCatalogue,
} from "../../src/lib/swap/multiCurrency";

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

type Mode = "ok" | "http500" | "all-zero" | "no-settlement" | "malformed";

interface Hit {
  path: string;
  url: string;
  headers: Record<string, string>;
}

const hits: Hit[] = [];
let mode: Mode = "ok";

// v2 shape: (ticker, network) pairs, lowercase network codes.
const CURRENCIES: Array<Record<string, unknown>> = [
  { ticker: "usdt", name: "Tether (BSC)", network: "bsc", isFiat: false, isAvailable: true },
  { ticker: "btc", name: "Bitcoin", network: "btc", isFiat: false, isAvailable: true },
  { ticker: "eth", name: "Ethereum", network: "eth", isFiat: false, isAvailable: true },
  { ticker: "xrp", name: "XRP", network: "xrp", isFiat: false, isAvailable: true },
  { ticker: "ton", name: "Toncoin", network: "ton", isFiat: false, isAvailable: false },
  { ticker: "matic", name: "Polygon", network: "matic", isFiat: false, available: "maintenance" },
  { ticker: "usd", name: "US Dollar", network: "fiat", isFiat: true, isAvailable: true },
  { ticker: "", name: "Broken", network: "x", isFiat: false, isAvailable: true },
  { ticker: "doge", name: "Dogecoin", network: "doge", isFiat: false, isAvailable: true },
  { ticker: "ada", name: "Cardano", network: "ada", isFiat: false, isAvailable: true },
];

const MIN_AMOUNT: Record<string, string> = {
  "usdt|bsc": "1",
  "btc|btc": "0.0001",
  "eth|eth": "0.001",
  "xrp|xrp": "1",
  "doge|doge": "0", // present but not positive -> rejected
  // ada|ada: missing -> 404 -> rejected
};

function startMock(): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers[k.toLowerCase()] = v;
    }
    hits.push({ path: url.pathname, url: url.toString(), headers });

    if (mode === "http500") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "simulated upstream failure" }));
      return;
    }

    if (url.pathname === "/v2/exchange/currencies") {
      if (mode === "malformed") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ unexpected: true }));
        return;
      }
      const list =
        mode === "no-settlement"
          ? CURRENCIES.filter((c) => !(c.ticker === "usdt" && c.network === "bsc"))
          : CURRENCIES;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(list));
      return;
    }

    if (url.pathname === "/v2/exchange/min-amount") {
      const from = url.searchParams.get("fromCurrency") ?? "";
      const fromNetwork = url.searchParams.get("fromNetwork") ?? "";
      if (mode === "all-zero") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ minAmount: "0" }));
        return;
      }
      const min = MIN_AMOUNT[`${from}|${fromNetwork}`];
      if (min === undefined) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "pair unavailable" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ minAmount: min }));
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

function service(base: string, over: Record<string, unknown> = {}): MultiCurrencyService {
  return new MultiCurrencyService(
    { http: nodeHttpGet },
    { enabled: true, apiKey: "mock-cn-key", baseUrl: `${base}/v2`, ...over },
  );
}

function assertClosed(label: string, cat: MultiCurrencyCatalogue): void {
  eq(`${label}: status is not VERIFIED`, cat.status !== "VERIFIED", true);
  eq(`${label}: advertisedLive = false`, cat.advertisedLive, false);
  eq(`${label}: zero acceptable assets`, cat.assets.length, 0);
}

function assertInvariants(label: string, cat: MultiCurrencyCatalogue): void {
  if (cat.advertisedLive) {
    eq(`${label}: advertisedLive implies VERIFIED`, cat.status, "VERIFIED");
    check(`${label}: advertisedLive implies assets exist`, cat.assets.length > 0);
    check(
      `${label}: every advertised asset is liveVerified`,
      cat.assets.every((a) => a.liveVerified === true),
    );
    check(
      `${label}: every advertised asset has a positive min`,
      cat.assets.every((a) => Number(a.minAmount) > 0),
    );
  } else {
    eq(`${label}: no advertisement without verification`, cat.assets.length, 0);
  }
}

async function main(): Promise<void> {
  const mock = await startMock();
  try {
    console.log("\n── disabled flag ──");
    {
      hits.length = 0;
      const cat = await service(mock.base, { enabled: false }).catalogue();
      eq("disabled: status", cat.status, "DISABLED");
      assertClosed("disabled", cat);
      eq("disabled: made no provider call", hits.length, 0);
    }

    console.log("\n── provider key missing ──");
    {
      hits.length = 0;
      const cat = await service(mock.base, { apiKey: undefined }).catalogue();
      eq("no-key: status", cat.status, "PROVIDER_KEY_MISSING");
      assertClosed("no-key", cat);
      eq("no-key: made no provider call", hits.length, 0);
    }

    console.log("\n── verified catalogue ──");
    {
      mode = "ok";
      hits.length = 0;
      const cat = await service(mock.base).catalogue();
      eq("ok: status", cat.status, "VERIFIED");
      eq("ok: advertisedLive", cat.advertisedLive, true);
      eq("ok: settlement asset", cat.settlementAsset, "USDT.BEP20");
      eq(
        "ok: only verified active non-fiat non-settlement assets",
        cat.assets.map((a) => a.ticker).join(","),
        "btc,eth,xrp",
      );
      check(
        "ok: every asset is liveVerified with a positive min",
        cat.assets.every((a) => a.liveVerified === true && Number(a.minAmount) > 0),
      );
      const reasons = new Map(cat.rejected.map((r) => [r.ticker, r.reason]));
      eq("ok: fiat excluded", reasons.get("usd"), "FIAT");
      eq("ok: settlement excluded", reasons.get("usdt"), "SETTLEMENT_ASSET");
      eq("ok: disabled boolean excluded", reasons.get("ton"), "UNAVAILABLE");
      eq("ok: maintenance string excluded", reasons.get("matic"), "UNAVAILABLE");
      eq("ok: empty ticker excluded", reasons.get(""), "EMPTY_TICKER");
      eq("ok: zero min excluded", reasons.get("doge"), "MIN_AMOUNT_INVALID");
      eq("ok: missing min excluded", reasons.get("ada"), "MIN_AMOUNT_MISSING");

      const listHit = hits.find((h) => h.path === "/v2/exchange/currencies");
      check("ok: fetched the active currency list", listHit !== undefined);
      eq("ok: api key header sent", listHit?.headers["x-changenow-api-key"], "mock-cn-key");
      const minHits = hits.filter((h) => h.path === "/v2/exchange/min-amount");
      eq("ok: one min-amount call per candidate", minHits.length, 5);
      check(
        "ok: settlement/fiat/unavailable never queried for min",
        !minHits.some((h) => h.url.includes("fromCurrency=usdt")),
      );
      const btcMin = minHits.find((h) => h.url.includes("fromCurrency=btc"));
      check("ok: min-amount uses v2 currency+network", btcMin !== undefined && btcMin.url.includes("fromNetwork=btc"));
      check("ok: min-amount targets settlement network", btcMin !== undefined && btcMin.url.includes("toNetwork=bsc"));
      eq("ok: asset ids are symbol.network", cat.assets.map((a) => a.id).join(","), "btc.btc,eth.eth,xrp.xrp");
      assertInvariants("ok", cat);
    }

    console.log("\n── bounded verification ──");
    {
      mode = "ok";
      hits.length = 0;
      const cat = await service(mock.base, { maxAssets: 1 }).catalogue();
      eq("bound: one asset accepted", cat.assets.length, 1);
      const minHits = hits.filter((h) => h.path === "/v2/exchange/min-amount");
      eq("bound: only one min-amount call", minHits.length, 1);
      assertInvariants("bound", cat);
    }

    console.log("\n── every minimum zero ──");
    {
      mode = "all-zero";
      const cat = await service(mock.base).catalogue();
      eq("zero-min: status", cat.status, "NO_ACCEPTABLE_ASSETS");
      assertClosed("zero-min", cat);
    }

    console.log("\n── settlement asset unavailable ──");
    {
      mode = "no-settlement";
      const cat = await service(mock.base).catalogue();
      eq("no-settlement: status", cat.status, "NO_ACCEPTABLE_ASSETS");
      assertClosed("no-settlement", cat);
      check(
        "no-settlement: settlement reported unavailable",
        cat.rejected.some((r) => r.ticker === "usdt" && r.reason === "UNAVAILABLE"),
      );
    }

    console.log("\n── provider failure ──");
    {
      mode = "http500";
      const cat = await service(mock.base).catalogue();
      eq("http500: status", cat.status, "PROVIDER_UNAVAILABLE");
      assertClosed("http500", cat);
      check("http500: error surfaced", typeof cat.error === "string" && cat.error.length > 0);
    }

    console.log("\n── malformed catalogue ──");
    {
      mode = "malformed";
      const cat = await service(mock.base).catalogue();
      eq("malformed: status", cat.status, "NO_ACCEPTABLE_ASSETS");
      assertClosed("malformed", cat);
    }

    console.log("\n── env wiring ──");
    {
      const on = multiCurrencyConfigFromEnv({
        MULTI_CURRENCY_ENABLED: "true",
        CHANGENOW_API_KEY: " k ",
        CHANGENOW_LINK_ID: " lid ",
      });
      eq("env: flag on", on.enabled, true);
      eq("env: key trimmed", on.apiKey, "k");
      eq("env: linkId trimmed", on.linkId, "lid");
      eq("env: default settlement", on.settlementAsset, "USDT.BEP20");

      const one = multiCurrencyConfigFromEnv({ MULTI_CURRENCY_ENABLED: "1" });
      eq("env: '1' enables", one.enabled, true);

      const off = multiCurrencyConfigFromEnv({});
      eq("env: absent flag is off", off.enabled, false);
      eq("env: absent key is undefined", off.apiKey, undefined);
    }
  } finally {
    await mock.close();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
