// AUDIT — Round 2 currency capability matrix (hermetic: no network, no DB, no funds).
//
//   npx tsx scripts/audit/currency-matrix.ts
//
// Proves the Round 2 fixture requirement:
//   * >= 350 DISTINCT currency symbols (not 360 rows over 65 symbols);
//   * a separate count of (symbol, network) combinations;
//   * a symbol is not a network (`USDT` exists on BEP20/TRC20/...);
//   * only USDT.BEP20 is live-verified for settlement/withdrawal/payout;
//   * synthetic rows never claim a live capability;
//   * the seven capabilities are tracked separately.
//
// Writes docs/audit/ROUND_2_CURRENCY_CAPABILITY_MATRIX.csv and refreshes
// docs/audit/CURRENCY_CAPABILITY_MATRIX.csv.

import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

import {
  CAPABILITIES,
  allFixtures,
  liveDeclaredFixtures,
  toCsv,
  fixtureCounts,
  MIN_UNIQUE_SYMBOLS,
} from "../../src/lib/audit/currencyFixtures";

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

function main(): void {
  const live = liveDeclaredFixtures();
  const all = allFixtures();
  const generated = all.filter((f) => f.provenance !== "LIVE_DECLARED");
  const counts = fixtureCounts(all);
  const symbols = new Set(all.map((f) => f.symbol));

  console.log("\n── live declarations ──");
  eq("live: 18 declared pairs", live.length, 18);
  eq("live: every declared pair has a network", live.every((f) => f.network.length > 0), true);
  eq("live: every declared pair is verified", live.every((f) => f.liveVerified), true);

  const liveSettlement = live.filter((f) => f.capabilities.settlement);
  const liveWithdrawal = live.filter((f) => f.capabilities.withdrawal);
  const livePayout = live.filter((f) => f.capabilities.payout);
  eq("live: exactly one settlement asset", liveSettlement.length, 1);
  eq("live: settlement is USDT.BEP20", liveSettlement[0]?.id, "USDT.BEP20");
  eq("live: exactly one withdrawal asset", liveWithdrawal.length, 1);
  eq("live: exactly one payout asset", livePayout.length, 1);
  eq("live: USDT.BEP20 is the payout asset", livePayout[0]?.id, "USDT.BEP20");

  console.log("\n── Round 2 symbol requirement ──");
  check(
    `fixtures: at least ${MIN_UNIQUE_SYMBOLS} DISTINCT symbols (got ${symbols.size})`,
    symbols.size >= MIN_UNIQUE_SYMBOLS,
    `got ${symbols.size}`,
  );
  check(
    "fixtures: combination count exceeds symbol count",
    counts.assetNetworkCombinations > counts.uniqueSymbols,
    `${counts.assetNetworkCombinations} combos vs ${counts.uniqueSymbols} symbols`,
  );
  eq("counts: unique symbol count matches set", counts.uniqueSymbols, symbols.size);
  eq("fixtures: generated rows are not live-verified", generated.every((f) => !f.liveVerified), true);
  eq("fixtures: only LIVE_DECLARED rows are verified", all.filter((f) => f.liveVerified).length, live.length);
  eq("fixtures: every row names a network", all.every((f) => f.network.trim().length > 0), true);
  eq(
    "fixtures: every row labels provenance",
    all.every(
      (f) =>
        f.provenance === "LIVE_DECLARED" ||
        f.provenance === "PROVIDER_FIXTURE" ||
        f.provenance === "SYNTHETIC_FIXTURE",
    ),
    true,
  );
  eq(
    "fixtures: synthetic rows have no live capability",
    all
      .filter((f) => f.provenance === "SYNTHETIC_FIXTURE")
      .every((f) => CAPABILITIES.every((c) => !f.capabilities[c])),
    true,
  );
  eq(
    "fixtures: provider fixtures are unverified (not live)",
    all
      .filter((f) => f.provenance === "PROVIDER_FIXTURE")
      .every((f) => f.verification === "PROVIDER_DECLARED_UNVERIFIED"),
    true,
  );

  console.log("\n── maintenance / memo / limits ──");
  check("fixtures: some rows are under maintenance", counts.maintenanceRows > 0);
  check("fixtures: some rows require a memo", counts.memoRows > 0);
  eq(
    "fixtures: every row has a simulated minimum",
    all.every((f) => f.minSimulatedAmount.length > 0),
    true,
  );
  eq(
    "fixtures: every row has a simulated maximum",
    all.every((f) => f.maxSimulatedAmount.length > 0),
    true,
  );
  check("fixtures: live USDT.BEP20 is operational", all.find((f) => f.id === "USDT.BEP20")?.maintenance === "OPERATIONAL");

  console.log("\n── symbol != network ──");
  const bySymbol = new Map<string, Set<string>>();
  for (const f of all) {
    const s = bySymbol.get(f.symbol) ?? new Set<string>();
    s.add(f.networkCode);
    bySymbol.set(f.symbol, s);
  }
  const multiNetwork = [...bySymbol.entries()].filter(([, nets]) => nets.size > 1);
  check("USDT exists on more than one network", (bySymbol.get("USDT")?.size ?? 0) > 1);
  check("USDC exists on more than one network", (bySymbol.get("USDC")?.size ?? 0) > 1);
  check("at least 5 symbols span multiple networks", multiNetwork.length >= 5, String(multiNetwork.length));
  check(
    "row count exceeds distinct symbols",
    all.length > symbols.size,
    `${all.length} rows vs ${symbols.size} symbols`,
  );
  const ids = new Set(all.map((f) => f.id));
  eq("ids are unique (no duplicate currency/network row)", ids.size, all.length);

  console.log("\n── capability separation ──");
  for (const c of CAPABILITIES) {
    const n = all.filter((f) => f.capabilities[c]).length;
    console.log(`    ${c.padEnd(11)} ${String(n).padStart(3)} fixture rows`);
  }
  check(
    "checkout capability is not implied by exchange/swap",
    all.some((f) => f.capabilities.exchange && !f.capabilities.checkout),
  );
  check(
    "payout capability is not implied by deposit",
    all.some((f) => f.capabilities.deposit && !f.capabilities.payout),
  );
  const liveExchangeNotSettlement = live.filter((f) => f.capabilities.exchange && !f.capabilities.settlement);
  eq("live: no non-settlement asset is marked exchange", liveExchangeNotSettlement.length, 0);

  console.log("\n── separate counts ──");
  console.log(JSON.stringify(counts, null, 2));
  eq("counts: app-supported pairs", counts.appSupportedPairs, live.length);
  check("counts: provider fixtures > 0", counts.providerFixtures > 0);
  check("counts: synthetic fixtures > 0", counts.syntheticFixtures > 0);
  check("counts: unsupported capability flags > 0", counts.unsupportedCapabilities > 0);
  eq(
    "counts: provider + synthetic + live == total rows",
    counts.providerFixtures + counts.syntheticFixtures + counts.appSupportedPairs,
    all.length,
  );

  console.log("\n── CSV ──");
  const csv = toCsv(all);
  const lines = csv.trimEnd().split("\n");
  eq("csv: header + one row per fixture", lines.length, all.length + 1);
  check("csv: header lists all seven capabilities", CAPABILITIES.every((c) => lines[0].split(",").includes(c)));
  for (const col of [
    "provenance",
    "live_verified",
    "verification",
    "min_simulated_amount",
    "max_simulated_amount",
    "requires_memo",
    "maintenance",
  ]) {
    check(`csv: ${col} column present`, lines[0].split(",").includes(col));
  }

  const outDir = resolve(process.cwd(), "docs/audit");
  mkdirSync(outDir, { recursive: true });
  const round2 = resolve(outDir, "ROUND_2_CURRENCY_CAPABILITY_MATRIX.csv");
  writeFileSync(round2, csv, "utf8");
  const canonical = resolve(outDir, "CURRENCY_CAPABILITY_MATRIX.csv");
  writeFileSync(canonical, csv, "utf8");
  console.log(`    wrote ${round2} (${all.length} rows)`);
  console.log(`    wrote ${canonical} (${all.length} rows)`);

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();