// Runs the hermetic audit suites in order and prints a reproducible summary:
// command, exit code, duration, and the per-file "N passed/M failed" line
// emitted by each harness.
//
//   node scripts/run-audit.mjs   (or: npm run test:audit)
//
// Every suite here is offline: no network (except 127.0.0.1 loopback in
// mass-payouts-http), no database, no provider key, no funds. The Round 3
// disposable-PostgreSQL harness is NOT part of this command; run it explicitly
// with `npm run test:postgres:round3`. Redis/browser integration is reported
// as NOT RUN in docs/audit/ROUND_3_TEST_EXECUTION.md when unavailable.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const suites = [
  "scripts/audit/fee-policy-validation.ts",
  "scripts/audit/currency-matrix.ts",
  "scripts/audit/changenow-simulation.ts",
  "scripts/audit/changenow-lifecycle.ts",
  "scripts/audit/multi-currency-gate.ts",
  "scripts/audit/accounting-integrity.ts",
  "scripts/audit/auto-withdrawal-race.ts",
  "scripts/audit/refund-race.ts",
  "scripts/audit/mass-payouts-http.ts",
  // Round 3 — pure, hermetic reference implementations.
  "scripts/audit/persistent-accounting-model.ts",
  "scripts/audit/webhook-replay.ts",
  "scripts/audit/safety-config.ts",
  "scripts/audit/pricing-consistency.ts",
  // Writes docs/audit/ROUND_3_CURRENCY_CAPABILITIES.csv as a side effect.
  "scripts/audit/currency-capability-r3.ts",
];

const results = [];
let failedCount = 0;

for (const suite of suites) {
  const started = Date.now();
  console.log(`\n──────── ${suite} ────────`);
  const res = spawnSync(process.execPath, ["--import", "tsx", suite], {
    cwd: root,
    stdio: "inherit",
  });
  const durationMs = Date.now() - started;
  const ok = res.status === 0;
  if (!ok) failedCount++;
  results.push({ suite, ok, status: res.status, durationMs });
}

console.log("\n──────── audit summary ────────");
for (const r of results) {
  const secs = (r.durationMs / 1000).toFixed(1);
  console.log(
    `${r.ok ? "✓" : "✗"} ${r.suite}  exit=${r.status}  ${secs}s`,
  );
}

const totalMs = results.reduce((s, r) => s + r.durationMs, 0);
console.log(
  `\n${results.length - failedCount}/${results.length} audit suites passed in ${(totalMs / 1000).toFixed(1)}s.`,
);
if (failedCount > 0) process.exit(1);