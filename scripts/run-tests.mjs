// Runs the offline (hermetic) test suite in order and prints a summary.
//
//   node scripts/run-tests.mjs   (or: npm test)
//
// Every test here is deterministic: no network, no database, no funds. Tests
// that need a database or live chains (webhook-test, watcher-test) run
// separately so this suite stays fast and safe in CI.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const tests = [
  "scripts/isolation-test.mjs",
  "scripts/env-test.ts",
  "scripts/resilience-test.ts",
  "scripts/admin-test.ts",
  "scripts/captcha-test.ts",
  "scripts/checkout-test.ts",
  "scripts/pricing-test.ts",
  "scripts/features-test.ts",
  "scripts/security-test.ts",
  "scripts/auth-test.ts",
  "scripts/observability-test.ts",
  "scripts/migration-test.ts",
  "scripts/contract-test.ts",
  "scripts/seo-test.ts",
  "scripts/sweep-test.ts",
  "scripts/tolerance-test.ts",
  "scripts/autopayout-test.ts",
  "scripts/fee-engine-test.ts",
  "scripts/payouts-test.ts",
  "scripts/swap-router-test.ts",
  "scripts/catalogue-test.ts",
  "scripts/multi-asset-payout-test.ts",
  "scripts/cross-asset-payout-test.ts",
  "scripts/cross-chain-payin-test.ts",
  "scripts/payin-evaluate-test.ts",
];

const results = [];
for (const test of tests) {
  console.log(`\n──────── ${test} ────────`);
  const res = spawnSync(process.execPath, ["--import", "tsx", test], {
    cwd: root,
    stdio: "inherit",
  });
  const ok = res.status === 0;
  results.push({ test, ok });
  if (!ok) break; // stop at the first failure
}

console.log("\n──────── summary ────────");
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.test}`);

const failedCount = results.filter((r) => !r.ok).length;
if (failedCount > 0) {
  console.log(`\n${failedCount} test file(s) failed.`);
  process.exit(1);
}
console.log(`\nAll ${results.length} test files passed.`);
