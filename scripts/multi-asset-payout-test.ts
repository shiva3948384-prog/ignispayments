// Multi-asset payout client tests — offline, deterministic, no funds.
//
//   npx tsx scripts/multi-asset-payout-test.ts
//
// Covers the ChangeNOW v2 payout client that lets a merchant withdraw in a
// currency other than USDT-BEP20. Every HTTP call is faked.

import {
  ChangeNowPayoutClient,
  PayoutError,
  defaultPayoutHttp,
  multiAssetPayoutConfigFromEnv,
  type PayoutHttp,
  type PayoutHttpResponse,
} from "../src/lib/payout/multiAssetPayout";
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
type Reply = PayoutHttpResponse | { throws: string };

function fake(replies: Reply[]): { http: PayoutHttp; calls: Call[] } {
  const calls: Call[] = [];
  const http: PayoutHttp = async (url, init) => {
    calls.push({ url, init });
    const next = replies.shift();
    if (!next) throw new Error(`unexpected HTTP call: ${url}`);
    if ("throws" in next) throw new Error(next.throws);
    return next;
  };
  return { http, calls };
}

const KEY = "test-key-not-real";
const BASE = {
  apiKey: KEY,
  linkId: "partner-1",
  baseUrl: "https://api.changenow.io/v2",
};

function client(replies: Reply[], config = BASE) {
  const f = fake(replies);
  return { c: new ChangeNowPayoutClient(f.http, config), calls: f.calls };
}

function param(url: string, name: string): string | null {
  return new URL(url).searchParams.get(name);
}

function header(call: Call, name: string): string | undefined {
  const h = call.init?.headers ?? {};
  return h[name] ?? h[name.toLowerCase()];
}

async function main(): Promise<void> {
  console.log("multi-asset payout client");

  /* ------------------------- configuration --------------------------- */
  {
    const c = new ChangeNowPayoutClient(fake([]).http, {});
    eq("isConfigured false without a key", c.isConfigured(), false);
    for (const [label, fn] of [
      ["quote", () => c.quote({ target: { currency: "btc", network: "btc" }, fromAmount: "10" })],
      [
        "createOrder",
        () =>
          c.createOrder({
            target: { currency: "btc", network: "btc" },
            fromAmount: "10",
            recipientAddress: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
          }),
      ],
      ["status", () => c.status("abc")],
      ["minimumFromAmount", () => c.minimumFromAmount({ currency: "btc", network: "btc" })],
    ] as const) {
      let code = "";
      try {
        await fn();
      } catch (err) {
        code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
      }
      eq(`${label} fails closed without a key`, code, "PAYOUT_NOT_CONFIGURED");
    }
  }

  {
    const cfg = multiAssetPayoutConfigFromEnv({
      CHANGENOW_API_KEY: "  k  ",
      CHANGENOW_LINK_ID: "  l  ",
    });
    eq("config trims the key", cfg.apiKey, "k");
    eq("config trims the link id", cfg.linkId, "l");
  }

  /* ----------------------------- quote -------------------------------- */
  {
    const { c, calls } = client([
      { status: 200, body: { minAmount: 5 } },
      {
        status: 200,
        body: {
          fromAmount: 100,
          toAmount: 0.001234,
          depositFee: 0.0000071,
          withdrawalFee: 0.0001,
          validUntil: "2026-12-02T00:00:00.000Z",
          transactionSpeedForecast: "10-60",
          warningMessage: null,
        },
      },
    ]);
    const q = await c.quote({
      target: { currency: "BTC", network: "BTC" },
      fromAmount: "100",
    });
    eq("quote call count", calls.length, 2);
    eq("min-amount funding currency", param(calls[0].url, "fromCurrency"), "usdt");
    eq("min-amount funding network", param(calls[0].url, "fromNetwork"), "bsc");
    eq("min-amount target currency", param(calls[0].url, "toCurrency"), "btc");
    eq("min-amount target network", param(calls[0].url, "toNetwork"), "btc");
    eq("min-amount flow", param(calls[0].url, "flow"), "standard");
    eq("api key header", header(calls[0], "x-changenow-api-key"), KEY);
    eq("estimate fromAmount", param(calls[1].url, "fromAmount"), "100");
    eq("estimate type direct", param(calls[1].url, "type"), "direct");
    eq("estimate linkId", param(calls[1].url, "linkId"), "partner-1");
    eq("quote normalises ticker", q.toCurrency, "btc");
    eq("quote normalises network", q.toNetwork, "btc");
    eq("quote output", q.toAmount, "0.001234");
    eq("quote minimum", q.minFromAmount, "5");
    eq("quote deposit fee", q.depositFee, "0.0000071");
    eq("quote withdrawal fee", q.withdrawalFee, "0.0001");
    eq("quote speed", q.speedForecast, "10-60");
    eq("quote provider", q.provider, "changenow");
    eq("quote validUntil", q.validUntil, "2026-12-02T00:00:00.000Z");
  }

  {
    const { c, calls } = client([{ status: 200, body: { minAmount: 50 } }]);
    let code = "";
    let message = "";
    try {
      await c.quote({ target: { currency: "btc", network: "btc" }, fromAmount: "49.999" });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
      message = err instanceof Error ? err.message : "";
    }
    eq("below minimum is refused", code, "PAYOUT_BELOW_MINIMUM");
    eq("below minimum does not call estimate", calls.length, 1);
    check("below minimum message names the minimum", message.includes("50"), message);
  }

  {
    const { c, calls } = client([
      { status: 200, body: { minAmount: 5 } },
      { status: 200, body: { toAmount: "0.0001" } },
    ]);
    const q = await c.quote({
      target: { currency: "btc", network: "btc" },
      fromAmount: "5.000000000000000001",
    });
    eq("18-dp amount is accepted", q.fromAmount, "5.000000000000000001");
    eq("calls", calls.length, 2);
  }

  for (const bad of ["0", "-1", "abc", "", "1.1234567890123456789", " "]) {
    const { c, calls } = client([]);
    let code = "";
    try {
      await c.quote({ target: { currency: "btc", network: "btc" }, fromAmount: bad });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq(`invalid amount ${JSON.stringify(bad)} rejected`, code, "PAYOUT_INVALID");
    eq(`invalid amount ${JSON.stringify(bad)} makes no HTTP call`, calls.length, 0);
  }

  {
    const { c, calls } = client([
      { status: 200, body: { minAmount: 5 } },
      { status: 200, body: { toAmount: 0 } },
    ]);
    let code = "";
    try {
      await c.quote({ target: { currency: "btc", network: "btc" }, fromAmount: "10" });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq("zero estimate rejected", code, "PAYOUT_BAD_RESPONSE");
    eq("zero estimate call count", calls.length, 2);
  }

  {
    const { c } = client([{ status: 200, body: { minAmount: 0 } }]);
    let code = "";
    try {
      await c.minimumFromAmount({ currency: "btc", network: "btc" });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq("zero minimum rejected", code, "PAYOUT_BAD_RESPONSE");
  }

  /* --------------------------- provider errors ------------------------ */
  {
    const { c } = client([
      { status: 401, body: { error: "invalid_api_key", message: "API key is invalid" } },
    ]);
    let err: PayoutError | null = null;
    try {
      await c.minimumFromAmount({ currency: "btc", network: "btc" });
    } catch (e) {
      err = e instanceof PayoutError ? e : null;
    }
    eq("401 code", err?.code, "PAYOUT_PROVIDER");
    eq("401 status preserved", err?.httpStatus, 401);
    eq("401 is permanent", err?.transient, false);
    check("401 keeps the provider code", err?.message.includes("invalid_api_key") ?? false);
    check(
      "401 never leaks the api key",
      !(err?.message.includes(KEY) ?? true),
      err?.message,
    );
  }

  for (const status of [429, 500, 503]) {
    const { c } = client([{ status, body: { error: "busy", message: "try again" } }]);
    let err: PayoutError | null = null;
    try {
      await c.minimumFromAmount({ currency: "btc", network: "btc" });
    } catch (e) {
      err = e instanceof PayoutError ? e : null;
    }
    eq(`${status} is transient`, err?.transient, true);
  }

  {
    const { c } = client([{ throws: "ETIMEDOUT" }]);
    let err: PayoutError | null = null;
    try {
      await c.minimumFromAmount({ currency: "btc", network: "btc" });
    } catch (e) {
      err = e instanceof PayoutError ? e : null;
    }
    eq("network failure code", err?.code, "PAYOUT_NETWORK");
    eq("network failure is transient", err?.transient, true);
  }

  /* ---------------------------- create order -------------------------- */
  const BTC_ADDRESS = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";
  const EVM_REFUND = "0x6a53866142B2D57fd5330BaB4294d7FACA1469ec";

  {
    const { c, calls } = client([
      {
        status: 200,
        body: {
          id: "order-1",
          payinAddress: "0x1111111111111111111111111111111111111111",
          payoutAddress: BTC_ADDRESS,
          amount: "100",
          toAmount: "0.0012",
          status: "waiting",
          validUntil: "2026-12-02T00:00:00.000Z",
        },
      },
    ]);
    const o = await c.createOrder({
      target: { currency: "BTC", network: "BTC" },
      fromAmount: "100",
      recipientAddress: BTC_ADDRESS,
      refundAddress: EVM_REFUND,
    });
    eq("create call count", calls.length, 1);
    eq("create method", calls[0].init?.method, "POST");
    const body = JSON.parse(String(calls[0].init?.body));
    eq("body fromCurrency", body.fromCurrency, "usdt");
    eq("body fromNetwork", body.fromNetwork, "bsc");
    eq("body toCurrency", body.toCurrency, "btc");
    eq("body toNetwork", body.toNetwork, "btc");
    eq("body fromAmount", body.fromAmount, "100");
    eq("body address", body.address, BTC_ADDRESS);
    eq("body refundAddress", body.refundAddress, EVM_REFUND);
    eq("body flow", body.flow, "standard");
    eq("body type", body.type, "direct");
    eq("body linkId", body.linkId, "partner-1");
    eq("order id", o.id, "order-1");
    eq("order payin", o.payinAddress, "0x1111111111111111111111111111111111111111");
    eq("order output", o.toAmount, "0.0012");
    eq("order status", o.status, "waiting");
  }

  {
    const { c, calls } = client([
      {
        status: 200,
        body: {
          id: "order-2",
          payinAddress: "0x2222222222222222222222222222222222222222",
          amount: "10",
          status: "waiting",
        },
      },
    ]);
    const o = await c.createOrder({
      target: { currency: "trx", network: "trx" },
      fromAmount: "10",
      recipientAddress: "TQ5NMqJjv9T6KzZ7Q1s2b3c4d5e6f7g8h9",
    });
    eq("tron address accepted", o.toNetwork, "trx");
    eq("no refund address when omitted", o.refundAddress, undefined);
  }

  {
    const { c, calls } = client([]);
    let code = "";
    try {
      await c.createOrder({
        target: { currency: "usdt", network: "bsc" },
        fromAmount: "10",
        recipientAddress: "0xINVALID",
      });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq("invalid EVM recipient rejected", code, "PAYOUT_INVALID");
    eq("invalid recipient makes no HTTP call", calls.length, 0);
  }

  {
    const { c, calls } = client([]);
    let code = "";
    try {
      await c.createOrder({
        target: { currency: "btc", network: "btc" },
        fromAmount: "10",
        recipientAddress: BTC_ADDRESS,
        refundAddress: "not-a-bep20-address",
      });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq("invalid refund address rejected", code, "PAYOUT_INVALID");
    eq("invalid refund makes no HTTP call", calls.length, 0);
  }

  {
    const { c } = client([
      { status: 200, body: { payinAddress: "0x3333333333333333333333333333333333333333" } },
    ]);
    let code = "";
    try {
      await c.createOrder({
        target: { currency: "btc", network: "btc" },
        fromAmount: "10",
        recipientAddress: BTC_ADDRESS,
      });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq("missing order id rejected", code, "PAYOUT_BAD_RESPONSE");
  }

  {
    const { c } = client([{ status: 200, body: { id: "x", payinAddress: "0xNOTVALID" } }]);
    let code = "";
    try {
      await c.createOrder({
        target: { currency: "btc", network: "btc" },
        fromAmount: "10",
        recipientAddress: BTC_ADDRESS,
      });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq("invalid payin address rejected", code, "PAYOUT_BAD_RESPONSE");
  }

  {
    const { c } = client([{ status: 400, body: { error: "not_valid_address", message: "bad" } }]);
    let err: PayoutError | null = null;
    try {
      await c.createOrder({
        target: { currency: "btc", network: "btc" },
        fromAmount: "10",
        recipientAddress: BTC_ADDRESS,
      });
    } catch (e) {
      err = e instanceof PayoutError ? e : null;
    }
    eq("provider 400 is permanent", err?.transient, false);
    check("provider address error is surfaced", err?.message.includes("not_valid_address") ?? false);
  }

  /* ------------------------------ status ------------------------------ */
  {
    const { c, calls } = client([
      {
        status: 200,
        body: { id: "order-1", status: "finished", toAmount: "0.0012", payoutHash: "0xabc" },
      },
    ]);
    const s = await c.status("order-1");
    eq("status id param", param(calls[0].url, "id"), "order-1");
    eq("status finished", s.status, "finished");
    eq("status output", s.toAmount, "0.0012");
    eq("status tx hash", s.txHash, "0xabc");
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
    ["something-new", "unknown"],
  ] as const) {
    const { c } = client([{ status: 200, body: { id: "x", status: provider } }]);
    const s = await c.status("x");
    eq(`status ${provider} -> ${mapped}`, s.status, mapped);
  }

  {
    const { c } = client([]);
    let code = "";
    try {
      await c.status("   ");
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq("empty order id rejected", code, "PAYOUT_INVALID");
  }

  /* --------------------------- ticker validation ---------------------- */
  for (const bad of ["", "b tc", "btc/eth", "x".repeat(21)]) {
    const { c, calls } = client([]);
    let code = "";
    try {
      await c.minimumFromAmount({ currency: bad, network: "btc" });
    } catch (err) {
      code = err instanceof PayoutError ? err.code : "NOT_PAYOUT_ERROR";
    }
    eq(`invalid ticker ${JSON.stringify(bad)} rejected`, code, "PAYOUT_INVALID");
    eq(`invalid ticker ${JSON.stringify(bad)} makes no HTTP call`, calls.length, 0);
  }

  /* ---------------------------- default http -------------------------- */
  {
    const http = defaultPayoutHttp();
    eq("default http is a function", typeof http, "function");
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
