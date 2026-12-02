// Generates the committed cross-chain catalogue snapshot from ChangeNOW's
// public endpoint. READ-ONLY: no API key, no order, no funds.
//
//   npx tsx scripts/audit/generate-catalogue-snapshot.ts
//
// The UI reads the generated JSON, so the site never needs a runtime provider
// call, a feature flag, or a key just to render the catalogue.

import { writeFileSync } from "node:fs";
import path from "node:path";

const URL = "https://api.changenow.io/v2/exchange/currencies?active=true&flow=standard";
const OUT = path.resolve("src/lib/swap/catalogue-snapshot.json");

interface Row {
  ticker?: string;
  name?: string;
  network?: string;
  isFiat?: boolean;
}

async function main(): Promise<void> {
  const res = await fetch(URL, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`catalogue HTTP ${res.status}`);
  const rows = (await res.json()) as Row[];
  if (!Array.isArray(rows)) throw new Error("catalogue is not an array");

  // Keep third-party branding out of the product. This drops the vendor's own
  // token (named "ChangeNOW Token"), not the provider integration.
  const BRAND = /changenow/i;
  let excludedBrandRows = 0;

  const seen = new Set<string>();
  const assets: Array<{ ticker: string; name: string; network: string }> = [];
  for (const r of rows) {
    const ticker = (r.ticker ?? "").trim();
    const network = (r.network ?? "").trim();
    if (!ticker || !network || r.isFiat === true) continue;
    if (BRAND.test((r.name ?? "").trim())) {
      excludedBrandRows++;
      continue;
    }
    const id = `${ticker}.${network}`;
    if (seen.has(id)) continue;
    seen.add(id);
    assets.push({ ticker, name: (r.name ?? ticker).trim(), network });
  }
  assets.sort((a, b) => a.ticker.localeCompare(b.ticker) || a.network.localeCompare(b.network));

  const symbols = new Set(assets.map((a) => a.ticker));
  const snapshot = {
    generatedAt: new Date().toISOString(),
    source: URL,
    settlement: "USDT.BEP20",
    totalRows: rows.length,
    fiatRows: rows.filter((r) => r.isFiat === true).length,
    excludedBrandRows,
    assets,
    counts: {
      assets: assets.length,
      symbols: symbols.size,
      networks: new Set(assets.map((a) => a.network)).size,
    },
  };

  writeFileSync(OUT, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  console.log(
    `wrote ${OUT}\n  assets=${assets.length} symbols=${symbols.size} networks=${snapshot.counts.networks} fiat_rows=${snapshot.fiatRows} excluded_brand_rows=${excludedBrandRows}`,
  );
  if (symbols.size < 350) {
    console.error("FAILED: fewer than 350 distinct symbols");
    process.exit(1);
  }
  console.log("OK: >=350 distinct symbols.");
}

void main();
