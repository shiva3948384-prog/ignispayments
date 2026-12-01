// AUDIT — Round 3 fail-safe environment guard (pure, hermetic).
//
//   npx tsx scripts/audit/safety-config.ts
//
// Proves src/lib/audit/safetyGuard.ts fails CLOSED: missing config, production
// NODE_ENV, live feature flags, non-loopback databases and missing mock
// providers all block an audit run. It also reads wrangler.jsonc to show the
// shipped live flags are exactly what the guard rejects.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  SIMULATION_ENV,
  UnsafeEnvironmentError,
  assertSimulationOnly,
  inspectSafety,
  isLoopbackDatabaseUrl,
} from "../../src/lib/audit/safetyGuard";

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

const root = resolve(process.cwd());
const wrangler = readFileSync(resolve(root, "wrangler.jsonc"), "utf8");
const swapEnabled = /"SWAP_ENABLED"\s*:\s*"true"/.test(wrangler);
const autoPayoutEnabled = /"AUTO_PAYOUT_ENABLED"\s*:\s*"true"/.test(wrangler);

console.log("\n==== fail-closed defaults ====");
const empty = inspectSafety({});
check("empty environment is unsafe", !empty.safe);
check("missing AUDIT_SIMULATION blocks", empty.reasons.includes("AUDIT_SIMULATION_NOT_SET"));
check("missing MOCK_PROVIDERS blocks", empty.reasons.includes("MOCK_PROVIDERS_NOT_SET"));
eq("no live flags detected in empty env", empty.liveFlags.length, 0);

eq("simulation env is safe", inspectSafety(SIMULATION_ENV).safe, true);

const prod = inspectSafety({ ...SIMULATION_ENV, NODE_ENV: "production" });
check("production NODE_ENV blocks", !prod.safe);
check("reason names production", prod.reasons.includes("PRODUCTION_NODE_ENV"));

console.log("\n==== live flags ====");
for (const key of ["SWAP_ENABLED", "AUTO_PAYOUT_ENABLED", "ENABLE_LIVE_WITHDRAWALS", "ENABLE_LIVE_PAYOUTS", "ENABLE_LIVE_REFUNDS"]) {
  const report = inspectSafety({ ...SIMULATION_ENV, [key]: "true" });
  check(`${key}=true blocks`, !report.safe);
  check(`${key} is reported`, report.liveFlags.includes(key));
}
const truthyVariants = inspectSafety({ ...SIMULATION_ENV, SWAP_ENABLED: "YES" });
check("alternate truthy spelling still blocks", !truthyVariants.safe);
const falseFlags = inspectSafety({
  ...SIMULATION_ENV,
  SWAP_ENABLED: "false",
  AUTO_PAYOUT_ENABLED: "0",
});
eq("explicit false flags are safe", falseFlags.safe, true);

console.log("\n==== shipped wrangler config ====");
eq("wrangler.jsonc ships SWAP_ENABLED=true", swapEnabled, true);
eq("wrangler.jsonc ships AUTO_PAYOUT_ENABLED=true", autoPayoutEnabled, true);
const shipped = inspectSafety({
  ...SIMULATION_ENV,
  SWAP_ENABLED: swapEnabled ? "true" : "false",
  AUTO_PAYOUT_ENABLED: autoPayoutEnabled ? "true" : "false",
});
check("an audit run with the shipped live flags is blocked", !shipped.safe);
check("both live flags are named", shipped.liveFlags.length === 2);

console.log("\n==== database locality ====");
check("loopback postgres accepted", isLoopbackDatabaseUrl("postgresql://u:p@127.0.0.1:55432/db"));
check("localhost accepted", isLoopbackDatabaseUrl("postgres://u:p@localhost:5432/db"));
check("IPv6 loopback accepted", isLoopbackDatabaseUrl("postgresql://u:p@[::1]:5432/db"));
check("sqlite file accepted", isLoopbackDatabaseUrl("file:./dev.db"));
check("remote postgres rejected", !isLoopbackDatabaseUrl("postgres://u:p@db.example.com:5432/db"));
check("https URL rejected", !isLoopbackDatabaseUrl("https://example.com/db"));
check("garbage rejected", !isLoopbackDatabaseUrl("not-a-url"));

const remoteDb = inspectSafety({
  ...SIMULATION_ENV,
  DATABASE_URL: "postgresql://u:p@db.example.com:5432/prod",
});
check("non-loopback DATABASE_URL blocks", !remoteDb.safe);
check("reason names the database", remoteDb.reasons.includes("NON_LOOPBACK_DATABASE_URL"));

console.log("\n==== credentials are warnings, not approval ====");
const creds = inspectSafety({
  ...SIMULATION_ENV,
  CHANGENOW_API_KEY: "synthetic-present",
  BNB_HOT_WALLET_PRIVATE_KEY: "synthetic-present",
});
check("simulation with credentials present is still safe", creds.safe);
eq("credential presence produces 2 warnings", creds.warnings.length, 2);
check(
  "warnings name the credentials",
  creds.warnings.some((w) => w.includes("CHANGENOW_API_KEY")) &&
    creds.warnings.some((w) => w.includes("BNB_HOT_WALLET_PRIVATE_KEY")),
);

console.log("\n==== assertSimulationOnly throws ====");
let thrown: UnsafeEnvironmentError | null = null;
try {
  assertSimulationOnly({ NODE_ENV: "production", SWAP_ENABLED: "true" });
} catch (err) {
  if (err instanceof UnsafeEnvironmentError) thrown = err;
}
check("throws UnsafeEnvironmentError", thrown !== null);
check("error carries every reason", (thrown?.reasons.length ?? 0) >= 3);
check("error message starts with the fail-safe prefix", (thrown?.message ?? "").startsWith("UNSAFE_AUDIT_ENVIRONMENT:"));

const ok = assertSimulationOnly(SIMULATION_ENV);
eq("returns a safe report for simulation env", ok.safe, true);
eq("mock providers acknowledged", ok.mockProviders, true);

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);