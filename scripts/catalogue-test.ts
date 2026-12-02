// Cross-chain catalogue snapshot integrity tests — offline, deterministic.
//
//   npx tsx scripts/catalogue-test.ts
//
// The UI advertises the ChangeNOW catalogue, so the committed snapshot must be
// internally consistent, non-trivial (>= 350 distinct symbols) and clearly
// labelled as catalogue-only. These tests guard against a hand-edited or
// truncated snapshot silently inflating the advertised number.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  CROSS_CHAIN_ASSETS,
  CROSS_CHAIN_COUNT,
  CROSS_CHAIN_GENERATED_AT,
  CROSS_CHAIN_NETWORK_COUNT,
  CROSS_CHAIN_SETTLEMENT,
  CROSS_CHAIN_SOURCE,
  CROSS_CHAIN_SYMBOL_COUNT,
} from "../src/lib/swap/catalogue";
import { CURRENCIES } from "../src/lib/currencies";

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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const raw = JSON.parse(
  readFileSync(path.join(root, "src/lib/swap/catalogue-snapshot.json"), "utf8"),
) as {
  generatedAt: string;
  source: string;
  settlement: string;
  totalRows: number;
  fiatRows: number;
  excludedBrandRows: number;
  assets: Array<{ ticker: string; name: string; network: string }>;
  counts: { assets: number; symbols: number; networks: number };
};

console.log("cross-chain catalogue snapshot");

/* ------------------------------ shape ---------------------------------- */
check("assets is a non-empty array", raw.assets.length > 0);
check(
  "totalRows equals assets plus fiat and excluded-brand rows",
  raw.totalRows === raw.assets.length + raw.fiatRows + raw.excludedBrandRows,
  `${raw.totalRows} != ${raw.assets.length} + ${raw.fiatRows} + ${raw.excludedBrandRows}`,
);
eq("settlement asset", raw.settlement, "USDT.BEP20");
check(
  "source is ChangeNOW's public currencies endpoint",
  raw.source ===
    "https://api.changenow.io/v2/exchange/currencies?active=true&flow=standard",
  raw.source,
);
check(
  "generatedAt is a valid ISO timestamp",
  !Number.isNaN(Date.parse(raw.generatedAt)) &&
    /^\d{4}-\d{2}-\d{2}T/.test(raw.generatedAt),
  raw.generatedAt,
);
check(
  "generatedAt is not in the future",
  Date.parse(raw.generatedAt) <= Date.now() + 60_000,
  raw.generatedAt,
);

/* ------------------------------ entries -------------------------------- */
let emptyField = 0;
let duplicateId = 0;
const ids = new Set<string>();
const tickers = new Set<string>();
const networks = new Set<string>();
for (const a of raw.assets) {
  const ticker = (a.ticker ?? "").trim();
  const name = (a.name ?? "").trim();
  const network = (a.network ?? "").trim();
  if (!ticker || !name || !network) emptyField++;
  if (ticker) tickers.add(ticker);
  if (network) networks.add(network);
  const id = `${ticker}.${network}`;
  if (ids.has(id)) duplicateId++;
  ids.add(id);
}
eq("no empty ticker/name/network", emptyField, 0);
eq("no duplicate ticker+network ids", duplicateId, 0);
check(
  "no third-party provider branding in asset names",
  raw.assets.every((a) => !/changenow/i.test(a.name)),
);

/* ------------------------------ counts --------------------------------- */
eq("counts.assets matches array length", raw.counts.assets, raw.assets.length);
eq("counts.symbols matches distinct tickers", raw.counts.symbols, tickers.size);
eq("counts.networks matches distinct networks", raw.counts.networks, networks.size);
eq("exported asset count matches snapshot", CROSS_CHAIN_COUNT, raw.assets.length);
eq("exported symbol count matches snapshot", CROSS_CHAIN_SYMBOL_COUNT, tickers.size);
eq("exported network count matches snapshot", CROSS_CHAIN_NETWORK_COUNT, networks.size);
eq("exported generatedAt", CROSS_CHAIN_GENERATED_AT, raw.generatedAt);
eq("exported source", CROSS_CHAIN_SOURCE, raw.source);
eq("exported settlement", CROSS_CHAIN_SETTLEMENT, "USDT.BEP20");

/* --------------------------- 350+ backing ------------------------------ */
check(
  "at least 350 distinct symbols (the advertised floor)",
  CROSS_CHAIN_SYMBOL_COUNT >= 350,
  `only ${CROSS_CHAIN_SYMBOL_COUNT}`,
);
check(
  "at least 350 asset/network pairs",
  CROSS_CHAIN_COUNT >= 350,
  `only ${CROSS_CHAIN_COUNT}`,
);
check("more than one network", CROSS_CHAIN_NETWORK_COUNT > 1);

/* ------------------------- known assets present ------------------------ */
for (const [ticker, network] of [
  ["btc", "btc"],
  ["eth", "eth"],
  ["usdt", "bsc"],
  ["usdc", "eth"],
  ["sol", "sol"],
  ["xrp", "xrp"],
] as const) {
  check(
    `contains ${ticker}/${network}`,
    CROSS_CHAIN_ASSETS.some((a) => a.ticker === ticker && a.network === network),
  );
}

/* --------------------------- exporter parity -------------------------- */
eq(
  "exporter ids are unique and match the count",
  new Set(CROSS_CHAIN_ASSETS.map((a) => a.id)).size,
  CROSS_CHAIN_COUNT,
);
check(
  "exporter ids use ticker.network",
  CROSS_CHAIN_ASSETS.every((a) => a.id === `${a.ticker}.${a.network}`),
);

/* --------------------- advertised copy stays in sync ------------------- */
const currenciesPage = readFileSync(
  path.join(root, "src/app/currencies/page.tsx"),
  "utf8",
);
check(
  "currencies page states the current native count",
  currenciesPage.includes(`${CURRENCIES.length} native assets accepted today`),
  `expected "${CURRENCIES.length} native assets accepted today"`,
);
check(
  "currencies page states the current catalogue symbol count",
  currenciesPage.includes(
    `${CROSS_CHAIN_SYMBOL_COUNT} cross-chain assets listed`,
  ),
  `expected "${CROSS_CHAIN_SYMBOL_COUNT} cross-chain assets listed"`,
);
check(
  "currencies page states the current network count",
  currenciesPage.includes(`across ${CROSS_CHAIN_NETWORK_COUNT} networks`),
  `expected "across ${CROSS_CHAIN_NETWORK_COUNT} networks"`,
);
check(
  "currencies page marks catalogue assets as activation pending",
  currenciesPage.includes("activation in progress"),
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
