// AUDIT — currency capability matrix (hermetic: no network, no DB, no funds).
//
//   npx tsx scripts/audit/currency-matrix.ts
//
// Writes docs/audit/CURRENCY_CAPABILITY_MATRIX.csv and proves:
//   * a symbol is not a network (`USDT` exists on BEP20/TRC20/...);
//   * only USDT.BEP20 is live-verified for settlement/withdrawal/payout;
//   * 350+ rows are FIXTURES, not a live "350+ coins" claim;
//   * the seven capabilities are tracked separately.

import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

import {
  CAPABILITIES,
  allFixtures,
  liveDeclaredFixtures,
  toCsv,
  TARGET_FIXTURE_COUNT,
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

  console.log("\n── fixtures ──");
  check(`fixtures: at least 350 rows (got ${all.length})`, all.length >= 350);
  eq("fixtures: deterministic target", all.length >= TARGET_FIXTURE_COUNT, true);
  eq("fixtures: generated rows are not live-verified", generated.every((f) => !f.liveVerified), true);
  eq("fixtures: only LIVE_DECLARED rows are verified", all.filter((f) => f.liveVerified).length, live.length);
  eq("fixtures: every row names a network", all.every((f) => f.network.trim().length > 0), true);
  eq("fixtures: every row labels provenance", all.every((f) => f.provenance === "LIVE_DECLARED" || f.provenance === "PROVIDER_FIXTURE" || f.provenance === "SYNTHETIC_FIXTURE"), true);

  console.log("\n── symbol != network ──");
  const symbols = new Map<string, Set<string>>();
  for (const f of all) {
    const s = symbols.get(f.symbol) ?? new Set<string>();
    s.add(f.networkCode);
    symbols.set(f.symbol, s);
  }
  const multiNetwork = [...symbols.entries()].filter(([, nets]) => nets.size > 1);
  check("USDT exists on more than one network", (symbols.get("USDT")?.size ?? 0) > 1);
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

  console.log("\n── CSV ──");
  const csv = toCsv(all);
  const lines = csv.trimEnd().split("\n");
  eq("csv: header + one row per fixture", lines.length, all.length + 1);
  check("csv: header lists all seven capabilities", CAPABILITIES.every((c) => lines[0].split(",").includes(c)));
  check("csv: provenance column present", lines[0].split(",").includes("provenance"));
  check("csv: live_verified column present", lines[0].split(",").includes("live_verified"));

  const outDir = resolve(process.cwd(), "docs/audit");
  mkdirSync(outDir, { recursive: true });
  const outFile = resolve(outDir, "CURRENCY_CAPABILITY_MATRIX.csv");
  writeFileSync(outFile, csv, "utf8");
  console.log(`    wrote ${outFile} (${all.length} rows)`);

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();