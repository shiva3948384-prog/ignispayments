// AUDIT — Round 3 currency capability labelling (hermetic).
//
//   npx tsx scripts/audit/currency-capability-r3.ts
//
// Round 2 reported 360 distinct fixture symbols, 812 asset-network rows and 18
// app-declared pairs — but labelled every declared pair "LIVE_VERIFIED". This
// harness writes the corrected Round 3 matrix with seven evidence categories
// and asserts that nothing is advertised as a live capability.

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  CAPABILITIES,
  EVIDENCE_CATEGORIES,
  allFixtures,
  capabilityEvidence,
  capabilityEvidenceCounts,
  capabilityRowSummary,
  fixtureCounts,
  liveDeclaredFixtures,
  toCapabilityCsv,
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

const rows = allFixtures();
const live = liveDeclaredFixtures();
const counts = fixtureCounts(rows);
const evidence = capabilityEvidenceCounts(rows);
const symbols = new Set(rows.map((r) => r.symbol));

console.log("\n==== fixture counts unchanged from Round 2 ====");
eq("360 distinct symbols", counts.uniqueSymbols, 360);
eq("812 asset-network combinations", counts.assetNetworkCombinations, 812);
eq("18 app-declared pairs", counts.appSupportedPairs, 18);
eq("15 distinct symbols in the checkout registry", new Set(live.map((r) => r.symbol)).size, 15);
eq("fixture rows equal 812", rows.length, 812);
eq("unique symbol set matches count", symbols.size, 360);

console.log("\n==== evidence categories ====");
eq("seven evidence categories", EVIDENCE_CATEGORIES.length, 7);
eq(
  "18 rows are REGISTRY_DECLARED (not LIVE_VERIFIED)",
  evidence.evidenceCategories.REGISTRY_DECLARED,
  18,
);
eq(
  "671 rows are PROVIDER_CAPABILITY_UNVERIFIED",
  evidence.evidenceCategories.PROVIDER_CAPABILITY_UNVERIFIED,
  671,
);
eq("123 rows are SYNTHETIC_FIXTURE", evidence.evidenceCategories.SYNTHETIC_FIXTURE, 123);
eq("zero rows advertised as live", evidence.advertisedAsLiveRows, 0);
check("some capabilities require external review", evidence.externalReviewRows > 0);

console.log("\n==== USDT.BEP20 is the only gated live path ====");
const usdt = rows.find((r) => r.id === "USDT.BEP20");
check("USDT.BEP20 exists", usdt !== undefined);
if (usdt) {
  for (const cap of ["settlement", "withdrawal", "payout"] as const) {
    const cell = capabilityEvidence(usdt, cap);
    eq(`USDT.BEP20 ${cap} is MOCK_TESTED`, cell.status, "MOCK_TESTED");
    check(`USDT.BEP20 ${cap} still needs external review`, cell.externalReviewRequired);
    check(`USDT.BEP20 ${cap} is not advertised live`, !cell.advertisedAsLive);
  }
  eq(
    "USDT.BEP20 checkout is REGISTRY_DECLARED",
    capabilityEvidence(usdt, "checkout").status,
    "REGISTRY_DECLARED",
  );
}
const liveWithdrawal = live.filter((r) => r.capabilities.withdrawal);
eq("exactly one withdrawal-capable declared pair", liveWithdrawal.length, 1);
eq("it is USDT.BEP20", liveWithdrawal[0]?.id, "USDT.BEP20");

console.log("\n==== no registry row claims provider evidence ====");
check(
  "no LIVE_VERIFIED evidence category exists",
  !Object.keys(evidence.evidenceCategories).includes("LIVE_VERIFIED"),
);
check(
  "no row advertises a live capability",
  rows.every((row) => capabilityRowSummary(row).advertisedAsLive === false),
);
check(
  "no provider fixture is labelled REGISTRY_DECLARED",
  rows
    .filter((row) => row.provenance === "PROVIDER_FIXTURE")
    .every((row) => capabilityRowSummary(row).evidenceCategory !== "REGISTRY_DECLARED"),
);
check(
  "every capability cell uses a valid evidence category",
  rows.every((row) =>
    CAPABILITIES.every((cap) => EVIDENCE_CATEGORIES.includes(capabilityEvidence(row, cap).status)),
  ),
);
check(
  "unsupported capabilities are labelled UNSUPPORTED",
  rows.every((row) =>
    CAPABILITIES.every((cap) =>
      row.capabilities[cap] ? true : capabilityEvidence(row, cap).status === "UNSUPPORTED",
    ),
  ),
);

console.log("\n==== capability separation ====");
for (const cap of CAPABILITIES) {
  const tag = JSON.stringify(evidence.perCapability[cap]);
  console.log(`    ${cap.padEnd(11)} ${tag}`);
}
check(
  "checkout evidence is not implied by exchange/swap",
  rows.some((r) => r.capabilities.exchange && !r.capabilities.checkout),
);
check(
  "payout evidence is not implied by deposit",
  rows.some((r) => r.capabilities.deposit && !r.capabilities.payout),
);
eq(
  "only 18 rows are checkout-capable",
  rows.filter((r) => r.capabilities.checkout).length,
  18,
);
eq(
  "only one row is settlement-capable",
  rows.filter((r) => r.capabilities.settlement).length,
  1,
);

console.log("\n==== CSV ====");
const csv = toCapabilityCsv(rows);
const lines = csv.trimEnd().split("\n");
eq("header + one row per fixture", lines.length, rows.length + 1);
const header = lines[0].split(",");
for (const col of [
  "evidence_category",
  "advertised_as_live",
  "external_review_required",
  ...CAPABILITIES.map((c) => `${c}_status`),
]) {
  check(`CSV column ${col}`, header.includes(col));
}
const advertisedColumn = header.indexOf("advertised_as_live");
const advertisedValues = lines.slice(1).map((l) => l.split(",")[advertisedColumn]);
check("every CSV row says advertised_as_live=false", advertisedValues.every((v) => v === "false"));
check("CSV contains no LIVE_VERIFIED literal", !csv.includes("LIVE_VERIFIED"));

const outDir = resolve(process.cwd(), "docs/audit");
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, "ROUND_3_CURRENCY_CAPABILITIES.csv");
writeFileSync(outFile, csv, "utf8");
console.log(`    wrote ${outFile} (${rows.length} rows)`);

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);