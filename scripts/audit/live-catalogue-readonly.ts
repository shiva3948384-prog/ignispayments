// READ-ONLY live probe — ChangeNOW catalogue + minimums. NO API key, NO order,
// NO funds. This script only reads two public endpoints and writes a JSON
// snapshot. It is NOT part of `npm run test:audit` (which must stay offline).
//
//   npx tsx scripts/audit/live-catalogue-readonly.ts
//
// What it proves:
//   * the real active universe size (rows / distinct symbols / pairs);
//   * the settlement pair (USDT on BSC) is present;
//   * a sample of minimums is positive via v2's (currency, network) parameters;
//   * the estimate/order endpoint rejects an unkeyed call — i.e. actually
//     accepting a payment still requires CHANGENOW_API_KEY (Phase 3).

import { writeFileSync } from "node:fs";
import path from "node:path";

const BASE = "https://api.changenow.io/v2";
const SETTLEMENT = { currency: "usdt", network: "bsc" } as const;
const SAMPLE = [
  { currency: "btc", network: "btc" },
  { currency: "eth", network: "eth" },
  { currency: "xrp", network: "xrp" },
  { currency: "sol", network: "sol" },
  { currency: "doge", network: "doge" },
  { currency: "ada", network: "ada" },
];

interface CurrencyRow {
  ticker?: string;
  name?: string;
  network?: string;
  isFiat?: boolean;
}

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep raw text */
  }
  return { status: res.status, body };
}

async function main(): Promise<void> {
  console.log("READ-ONLY probe — no API key, no order, no funds.\n");

  const currencies = await getJson(`${BASE}/exchange/currencies?active=true&flow=standard`);
  if (currencies.status !== 200 || !Array.isArray(currencies.body)) {
    throw new Error(`currencies failed: HTTP ${currencies.status}`);
  }
  const rows = currencies.body as CurrencyRow[];
  const symbols = new Set(rows.map((r) => r.ticker).filter((t): t is string => !!t));
  const pairs = new Set(
    rows.map((r) => `${r.ticker ?? ""}|${r.network ?? ""}`).filter((p) => p !== "|"),
  );
  const fiatRows = rows.filter((r) => r.isFiat === true).length;
  const settlementPresent = rows.some(
    (r) => r.ticker === SETTLEMENT.currency && r.network === SETTLEMENT.network,
  );

  const samples: Array<Record<string, unknown>> = [];
  for (const asset of SAMPLE) {
    const url =
      `${BASE}/exchange/min-amount` +
      `?fromCurrency=${encodeURIComponent(asset.currency)}` +
      `&fromNetwork=${encodeURIComponent(asset.network)}` +
      `&toCurrency=${SETTLEMENT.currency}` +
      `&toNetwork=${SETTLEMENT.network}` +
      `&flow=standard`;
    const r = await getJson(url);
    const body = (r.body ?? {}) as Record<string, unknown>;
    const min = body.minAmount;
    samples.push({
      ...asset,
      httpStatus: r.status,
      minAmount: min ?? null,
      ok: r.status === 200 && typeof min === "number" && min > 0,
    });
  }

  // Prove an unkeyed estimate is rejected (no order is created by this call).
  const estimate = await getJson(
    `${BASE}/exchange/estimated-amount` +
      `?fromCurrency=btc&fromNetwork=btc&toCurrency=${SETTLEMENT.currency}` +
      `&toNetwork=${SETTLEMENT.network}&fromAmount=0.001&flow=standard&type=direct`,
  );

  const snapshot = {
    generatedAt: new Date().toISOString(),
    mode: "READ_ONLY_NO_KEY_NO_FUNDS",
    source: BASE,
    currencies: {
      rows: rows.length,
      distinctSymbols: symbols.size,
      distinctSymbolNetwork: pairs.size,
      fiatRows,
      meets350DistinctSymbols: symbols.size >= 350,
    },
    settlement: {
      asset: "USDT.BEP20",
      currency: SETTLEMENT.currency,
      network: SETTLEMENT.network,
      present: settlementPresent,
    },
    minAmountSamples: samples,
    estimateWithoutKey: {
      httpStatus: estimate.status,
      body: estimate.body,
      interpretation: "order/quote path requires CHANGENOW_API_KEY",
    },
    acceptance: {
      catalogueVerifiedReadOnly: true,
      orderCreationReady: false,
      advertisedAsLive: false,
      reason:
        "No CHANGENOW_API_KEY is configured; a currency is not 'accepted' until the order + settlement path is exercised.",
    },
  };

  const outPath = path.resolve("docs/audit/live-catalogue-readonly.json");
  writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

  console.log(`rows=${rows.length}  distinct_symbols=${symbols.size}  pairs=${pairs.size}  fiat_rows=${fiatRows}`);
  console.log(`>=350 distinct symbols: ${symbols.size >= 350 ? "YES" : "NO"}`);
  console.log(`settlement usdt/bsc present: ${settlementPresent}`);
  for (const s of samples) {
    console.log(`  min ${s.currency}/${s.network}: ${s.ok ? s.minAmount : `FAILED (HTTP ${s.httpStatus})`}`);
  }
  console.log(`unkeyed estimate: HTTP ${estimate.status}`);
  console.log(`\nwrote ${outPath}`);

  const ok =
    symbols.size >= 350 &&
    settlementPresent &&
    samples.filter((s) => s.ok).length >= 1 &&
    estimate.status === 401;
  if (!ok) {
    console.error("\nPROBE FAILED an expectation.");
    process.exit(1);
  }
  console.log("\nRead-only probe passed.");
}

void main();
