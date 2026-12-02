// Cross-chain pay-in client tests — offline, deterministic, no funds.
//
//   npx tsx scripts/cross-chain-payin-test.ts
//
// The provider is a fake HTTP function. It quotes a configurable rate so the
// "USD invoice -> crypto amount" solver is exercised without a live key.

import {
  ChangeNowPayinClient,
  crossChainPayinConfigFromEnv,
  PayinError,
  type PayinHttp,
  type PayinStatus,
} from "../src/lib/payin/crossChainPayin";
import type { JsonHttpInit } from "../src/lib/fee/providers";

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
  check(label, Object.is(got, want), `got ${String(got)}, want ${String(want)}`);
}

type Call = { url: string; init?: JsonHttpInit };
type Reply = { status: number; body: unknown } | { throws: string };

const KEY = "test-key-not-real";
const BASE = { apiKey: KEY, linkId: "partner-1", baseUrl: "https://api.changenow.io/v2" };
const PAYOUT = "0x6a53866142B2D57fd5330BaB4294d7FACA1469ec";

function fake(
  handler: (url: string) => Reply,
): { http: PayinHttp; calls: Call[] } {
  const calls: Call[] = [];
  const http: PayinHttp = async (url, init) => {
    calls.push({ url, init });
    const r = handler(url);
    if ("throws" in r) throw new Error(r.throws);
    return { status: r.status, body: r.body };
  };
  return { http, calls };
}

function param(url: string, name: string): string | null {
  return new URL(url).searchParams.get(name);
}

function header(call: Call, name: string): string | undefined {
  const h = call.init?.headers ?? {};
  return h[name] ?? h[name.toLowerCase()];
}

/** A provider that pays `rate` USDT per unit, minus a fixed fee. */
function rateHandler(rate: number, fee: number): (url: string) => Reply {
  return (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/exchange/min-amount")) {
      return { status: 200, body: { minAmount: 0.01 } };
    }
    const from = Number(u.searchParams.get("fromAmount") ?? "0");
    return {
      status: 200,
      body: {
        fromAmount: from,
        toAmount: Math.max(0, from * rate - fee),
        depositFee: 0,
        withdrawalFee: 0.01,
        transactionSpeedForecast: "1-15",
      },
    };
  };
}

async function main(): Promise<void> {
  console.log("cross-chain pay-in client");

  /* ---------------------------- configuration ------------------------- */
  {
    const c = new ChangeNowPayinClient((async () => ({ status: 500, body: {} })) as PayinHttp, {});
    eq("isConfigured false", c.isConfigured(), false);
    for (const [label, fn] of [
      ["quote", () => c.quoteForUsd({ asset: { currency: "xrp", network: "xrp" }, targetUsd: "10" })],
      [
        "create",
        () =>
          c.createOrder({
            asset: { currency: "xrp", network: "xrp" },
            fromAmount: "1",
            payoutAddress: PAYOUT,
          }),
      ],
      ["status", () => c.status("x")],
      ["min", () => c.minimumFromAmount({ currency: "xrp", network: "xrp" })],
    ] as const) {
      let code = "";
      try {
        await fn();
      } catch (err) {
        code = err instanceof PayinError ? err.code : "NOT_PAYIN_ERROR";
      }
      eq(`${label} fails closed without a key`, code, "PAYIN_NOT_CONFIGURED");
    }
  }

  {
    const cfg = crossChainPayinConfigFromEnv({
      CHANGENOW_API_KEY: "  k  ",
      CHANGENOW_LINK_ID: "  l  ",
    });
    eq("env key is trimmed", cfg.apiKey, "k");
    eq("env link id is trimmed", cfg.linkId, "l");
  }

  /* ------------------------------- quote ------------------------------ */
  {
    const { http, calls } = fake(rateHandler(100, 0));
    const c = new ChangeNowPayinClient(http, BASE);
    const q = await c.quoteForUsd({
      asset: { currency: "XRP", network: "XRP" },
      targetUsd: "10",
    });
    eq("quote normalises currency", q.fromCurrency, "xrp");
    eq("quote normalises network", q.fromNetwork, "xrp");
    eq("quote settlement currency", q.toCurrency, "usdt");
    eq("quote settlement network", q.toNetwork, "bsc");
    eq("quote amount for $10 at 100x", q.fromAmount, "0.1");
    eq("quote output >= target", Number(q.toAmount) >= 10, true);
    eq("min call", calls.filter((x) => x.url.includes("min-amount")).length, 1);
    eq("first estimate", param(calls[1].url, "fromAmount"), "0.01");
    eq("estimate type direct", param(calls[1].url, "type"), "direct");
    eq("estimate linkId", param(calls[1].url, "linkId"), "partner-1");
    eq("api key header", header(calls[1], "x-changenow-api-key"), KEY);
    eq("min uses settlement leg", param(calls[0].url, "toCurrency"), "usdt");
    eq("min uses settlement network", param(calls[0].url, "toNetwork"), "bsc");
  }

  {
    // A fixed fee makes the relationship non-linear; the quote must still
    // deliver at least the target.
    const { http } = fake(rateHandler(100, 0.5));
    const c = new ChangeNowPayinClient(http, BASE);
    const q = await c.quoteForUsd({ asset: { currency: "xrp", network: "xrp" }, targetUsd: "10" });
    check("fixed-fee quote reaches the target", Number(q.toAmount) >= 10, q.toAmount);
    check("fixed-fee quote is not grossly over target", Number(q.toAmount) <= 10.2, q.toAmount);
    check("fixed-fee quote is above the minimum", Number(q.fromAmount) >= 0.01, q.fromAmount);
  }

  {
    // First estimate comes in short; the correction pass must scale up.
    let n = 0;
    const { http } = fake((url) => {
      if (url.includes("min-amount")) return { status: 200, body: { minAmount: 0.01 } };
      n++;
      const from = Number(param(url, "fromAmount"));
      const out = n === 1 ? from * 50 : from * 100;
      return { status: 200, body: { fromAmount: from, toAmount: out } };
    });
    const c = new ChangeNowPayinClient(http, BASE);
    const q = await c.quoteForUsd({ asset: { currency: "xrp", network: "xrp" }, targetUsd: "10" });
    check("correction pass reaches the target", Number(q.toAmount) >= 10, q.toAmount);
    check("correction pass raised the deposit", Number(q.fromAmount) > 0.1, q.fromAmount);
  }

  {
    const { http } = fake(rateHandler(100, 0));
    const c = new ChangeNowPayinClient(http, BASE);
    let code = "";
    try {
      await c.quoteForUsd({ asset: { currency: "xrp", network: "xrp" }, targetUsd: "0" });
    } catch (err) {
      code = err instanceof PayinError ? err.code : "NOT_PAYIN_ERROR";
    }
    eq("zero target rejected", code, "PAYIN_INVALID");
  }

  {
    const { http } = fake(() => ({ status: 200, body: { minAmount: 0 } }));
    const c = new ChangeNowPayinClient(http, BASE);
    let code = "";
    try {
      await c.minimumFromAmount({ currency: "xrp", network: "xrp" });
    } catch (err) {
      code = err instanceof PayinError ? err.code : "NOT_PAYIN_ERROR";
    }
    eq("zero minimum rejected", code, "PAYIN_BAD_RESPONSE");
  }

  /* --------------------------- provider errors ------------------------ */
  {
    const { http } = fake(() => ({ status: 401, body: { error: "bad_key", message: "no" } }));
    const c = new ChangeNowPayinClient(http, BASE);
    let err: PayinError | null = null;
    try {
      await c.minimumFromAmount({ currency: "xrp", network: "xrp" });
    } catch (e) {
      err = e instanceof PayinError ? e : null;
    }
    eq("401 is a provider error", err?.code, "PAYIN_PROVIDER");
    eq("401 preserves status", err?.httpStatus, 401);
    eq("401 is permanent", err?.transient, false);
    check("401 never leaks the key", !(err?.message.includes(KEY) ?? true));
  }

  for (const status of [429, 500, 503]) {
    const { http } = fake(() => ({ status, body: { error: "busy" } }));
    const c = new ChangeNowPayinClient(http, BASE);
    let err: PayinError | null = null;
    try {
      await c.minimumFromAmount({ currency: "xrp", network: "xrp" });
    } catch (e) {
      err = e instanceof PayinError ? e : null;
    }
    eq(`${status} is transient`, err?.transient, true);
  }

  {
    const { http } = fake(() => ({ throws: "ETIMEDOUT" }));
    const c = new ChangeNowPayinClient(http, BASE);
    let err: PayinError | null = null;
    try {
      await c.minimumFromAmount({ currency: "xrp", network: "xrp" });
    } catch (e) {
      err = e instanceof PayinError ? e : null;
    }
    eq("network failure code", err?.code, "PAYIN_NETWORK");
    eq("network failure is transient", err?.transient, true);
  }

  /* ---------------------------- create order -------------------------- */
  {
    const { http, calls } = fake((url) => {
      if (url.endsWith("/exchange")) {
        return {
          status: 200,
          body: {
            id: "order-1",
            payinAddress: "rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh",
            payinExtraId: "12345",
            amount: "13.2",
            toAmount: "10.01",
            status: "waiting",
            validUntil: "2026-12-02T12:00:00.000Z",
          },
        };
      }
      return { status: 500, body: {} };
    });
    const c = new ChangeNowPayinClient(http, BASE);
    const o = await c.createOrder({
      asset: { currency: "XRP", network: "XRP" },
      fromAmount: "13.2",
      payoutAddress: PAYOUT,
    });
    eq("create method", calls[0].init?.method, "POST");
    const body = JSON.parse(String(calls[0].init?.body));
    eq("body fromCurrency", body.fromCurrency, "xrp");
    eq("body fromNetwork", body.fromNetwork, "xrp");
    eq("body toCurrency", body.toCurrency, "usdt");
    eq("body toNetwork", body.toNetwork, "bsc");
    eq("body amount", body.fromAmount, "13.2");
    eq("body address", body.address, PAYOUT);
    eq("body flow", body.flow, "standard");
    eq("body type", body.type, "direct");
    eq("body linkId", body.linkId, "partner-1");
    eq("order id", o.id, "order-1");
    eq("payin address can be non-EVM", o.payinAddress.startsWith("r"), true);
    eq("order output", o.toAmount, "10.01");
    eq("order status", o.status, "waiting");
    eq("order memo/tag", o.payinExtraId, "12345");
  }

  {
    const { http, calls } = fake(() => ({ status: 200, body: { id: "x", payinAddress: "r123" } }));
    const c = new ChangeNowPayinClient(http, BASE);
    let code = "";
    try {
      await c.createOrder({
        asset: { currency: "xrp", network: "xrp" },
        fromAmount: "1",
        payoutAddress: PAYOUT,
      });
    } catch (err) {
      code = err instanceof PayinError ? err.code : "NOT_PAYIN_ERROR";
    }
    eq("short payin address rejected", code, "PAYIN_BAD_RESPONSE");
    eq("short payin makes the call", calls.length, 1);
  }

  {
    const { http, calls } = fake(() => ({ status: 200, body: {} }));
    const c = new ChangeNowPayinClient(http, BASE);
    let code = "";
    try {
      await c.createOrder({
        asset: { currency: "xrp", network: "xrp" },
        fromAmount: "1",
        payoutAddress: "0xINVALID",
      });
    } catch (err) {
      code = err instanceof PayinError ? err.code : "NOT_PAYIN_ERROR";
    }
    eq("invalid settlement address rejected", code, "PAYIN_INVALID");
    eq("invalid settlement makes no HTTP call", calls.length, 0);
  }

  /* ------------------------------- status ----------------------------- */
  {
    const { http, calls } = fake(() => ({
      status: 200,
      body: { id: "order-1", status: "finished", toAmount: "10.02", payoutHash: "0xabc", payinHash: "0xdef" },
    }));
    const c = new ChangeNowPayinClient(http, BASE);
    const s = await c.status("order-1");
    eq("status id param", param(calls[0].url, "id"), "order-1");
    eq("status finished", s.status, "finished");
    eq("status output", s.toAmount, "10.02");
    eq("status payout hash", s.txHash, "0xabc");
    eq("status payin hash", s.payinHash, "0xdef");
  }

  for (const [provider, mapped] of [
    ["waiting", "waiting"],
    ["confirming", "confirming"],
    ["exchanging", "exchanging"],
    ["sending", "sending"],
    ["finished", "finished"],
    ["failed", "failed"],
    ["refunded", "refunded"],
    ["expired", "expired"],
    ["verifying", "verifying"],
    ["new-status", "unknown"],
  ] as const) {
    const { http } = fake(() => ({ status: 200, body: { id: "x", status: provider } }));
    const c = new ChangeNowPayinClient(http, BASE);
    const s = await c.status("x");
    eq(`status ${provider} -> ${mapped}`, s.status, mapped as PayinStatus);
  }

  {
    const { http } = fake(() => ({ status: 200, body: { id: "x" } }));
    const c = new ChangeNowPayinClient(http, BASE);
    let code = "";
    try {
      await c.status("  ");
    } catch (err) {
      code = err instanceof PayinError ? err.code : "NOT_PAYIN_ERROR";
    }
    eq("empty order id rejected", code, "PAYIN_INVALID");
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
