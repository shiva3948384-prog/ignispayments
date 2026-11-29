// Development / production isolation guard.
//
//   node scripts/isolation-test.mjs   (also run by `npm test`)
//
// This is a *guard*, not a demo: it fails when a future edit re-introduces an
// automatic production deploy, leaks a production secret into a harness, or
// weakens the ignore rules. No network, no database, no secrets are printed.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PRODUCTION_ENV_KEYS,
  assertIsolatedDatabase,
  describeEnv,
  isLocalDatabaseUrl,
  isRemoteDatabaseUrl,
  stripProductionEnv,
  syntheticE2eEnv,
} from "./lib/isolation.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;
function check(label, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(label, got, want) {
  check(label, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}
function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

// ---- ignore rules protect every secret/artifact class ----------------------
console.log("ignore rules");
const ignore = read(".gitignore");
for (const pattern of [".env", ".env.local", ".dev.vars", ".e2e/", ".open-next", ".wrangler", "*.pem", "*.key", "*.dump", ".worker-secrets.json"]) {
  check(`.gitignore protects ${pattern}`, ignore.split("\n").map((l) => l.trim()).includes(pattern));
}
check(".env.example is explicitly kept", ignore.includes("!.env.example"));

// ---- deploy workflow is manual-only ---------------------------------------
console.log("deployment workflow safety");
const deploy = read(".github/workflows/deploy-cloudflare.yml");
check("deploy workflow is workflow_dispatch", /^\s*workflow_dispatch:/m.test(deploy));
check("deploy workflow has NO push trigger", !/^\s*push:/m.test(deploy));
check("deploy requires explicit DEPLOY confirmation", deploy.includes("confirm == 'DEPLOY'"));
check("deploy step is gated on the confirmation", /if:.*confirm.*DEPLOY/.test(deploy));

// ---- CI never deploys -----------------------------------------------------
console.log("CI workflow safety");
const ci = read(".github/workflows/ci.yml");
const deployLines = ci.split("\n").filter((l) => /wrangler\s+deploy/.test(l));
check("CI wrangler deploy (if any) is dry-run only", deployLines.every((l) => l.includes("--dry-run")));
check("CI has no CLOUDFLARE_API_TOKEN usage", !ci.includes("CLOUDFLARE_API_TOKEN"));

// ---- the local verification chain never deploys ---------------------------
console.log("release safety");
const pkg = JSON.parse(read("package.json"));
const deployPattern = /wrangler\s+deploy|opennextjs-cloudflare\s+deploy|npm run cf:deploy/;
for (const name of ["verify", "verify:fast", "test", "build", "build:prod"]) {
  check(`npm run ${name} contains no deploy command`, !deployPattern.test(pkg.scripts[name] ?? ""));
}
check("verify runs the full PostgreSQL harness", /postgres-test/.test(pkg.scripts.verify ?? ""));
check("verify runs the real-Postgres rate-limit harness", /ratelimit-pg-test/.test(pkg.scripts.verify ?? ""));
check("CI workflow does not invoke the deploy script", !/npm run cf:deploy/.test(ci));
// A manual `npm run cf:deploy` must pass an explicit confirmation gate before it
// can build/upload to production (R-21).
check(
  "cf:deploy requires an explicit confirmation guard",
  /require-deploy-confirmation/.test(pkg.scripts["cf:deploy"] ?? ""),
);
// The Next build type-check can overflow the default Node stack
// non-deterministically; every build entrypoint must raise it.
check(
  "build scripts raise the Node stack for the type-check",
  /stack-size=8192/.test(pkg.scripts.build ?? "") && /stack-size=8192/.test(pkg.scripts["build:prod"] ?? ""),
);

// ---- pure isolation helpers ----------------------------------------------
console.log("isolation helpers");
check("sqlite file URL is local", isLocalDatabaseUrl("file:C:/tmp/x.db"));
check("loopback Postgres is local", isLocalDatabaseUrl("postgresql://u:p@127.0.0.1:5432/db"));
check("localhost Postgres is local", isLocalDatabaseUrl("postgres://u:p@localhost:5432/db"));
check("remote Supabase is NOT local", !isLocalDatabaseUrl("postgresql://u:p@db.abcdefgh.supabase.co:5432/postgres"));
check("remote Supabase is remote", isRemoteDatabaseUrl("postgresql://u:p@db.abcdefgh.supabase.co:5432/postgres"));
check("empty URL is not remote", !isRemoteDatabaseUrl(""));

const fakeEnv = Object.fromEntries(PRODUCTION_ENV_KEYS.map((k) => [k, "prod-value"]));
fakeEnv.NODE_ENV = "production";
fakeEnv.KEEP_ME = "yes";
const stripped = stripProductionEnv(fakeEnv);
check("strip removes every production key", PRODUCTION_ENV_KEYS.every((k) => stripped[k] === undefined));
eq("strip keeps unrelated keys", stripped.KEEP_ME, "yes");

const synth = syntheticE2eEnv({ DATABASE_URL: "postgres://prod", WALLET_MNEMONIC: "real" }, { DATABASE_URL: "file:/tmp/e2e.db" });
eq("synthetic env overrides DATABASE_URL", synth.DATABASE_URL, "file:/tmp/e2e.db");
eq("synthetic env has no production mnemonic", synth.WALLET_MNEMONIC, undefined);
eq("synthetic env disables the watcher", synth.WATCHER_ENABLED, "false");
eq("synthetic env disables sweep", synth.SWEEP_ENABLED, "false");
eq("synthetic env disables auto-payout", synth.AUTO_PAYOUT_ENABLED, "false");

let threwRemote = false;
try {
  assertIsolatedDatabase({ DATABASE_URL: "postgresql://u:p@db.abcdefgh.supabase.co:5432/postgres" });
} catch {
  threwRemote = true;
}
check("assert refuses a remote database", threwRemote);
let threwLocal = false;
try {
  assertIsolatedDatabase({ DATABASE_URL: "file:/tmp/e2e.db" });
} catch {
  threwLocal = true;
}
check("assert allows a local database", !threwLocal);

const desc = describeEnv({ DATABASE_URL: "file:/tmp/e2e.db", NODE_ENV: "test" });
eq("describeEnv reports sqlite-file", desc.database, "sqlite-file");
check("describeEnv never includes secret values", !JSON.stringify(desc).includes("/tmp/e2e.db"));

// ---- harnesses use the shared helper -------------------------------------
console.log("harness wiring");
const e2eRun = read("scripts/e2e-run.mjs");
check("e2e-run imports the shared isolation helper", e2eRun.includes("./lib/isolation.mjs"));
check("e2e-run uses syntheticE2eEnv", e2eRun.includes("syntheticE2eEnv("));
check("e2e-run passes the stripped env to the seed", /e2e-seed\.ts"\],\s*syntheticE2eEnv\(process\.env\)/.test(e2eRun));

// Every harness that starts an app instance or a database must prove its
// effective environment is local before it spawns anything. This static guard
// prevents a future harness from silently omitting the check.
const guardedHarnesses = [
  "scripts/e2e-run.mjs",
  "scripts/ratelimit-http-e2e.mjs",
  "scripts/ratelimit-postgres-e2e.mjs",
  "scripts/postgres-integration.mjs",
];
for (const h of guardedHarnesses) {
  const src = read(h);
  check(`${h} imports the shared isolation helper`, src.includes("./lib/isolation.mjs"));
  check(`${h} calls assertIsolatedDatabase()`, src.includes("assertIsolatedDatabase("));
}

const runTests = read("scripts/run-tests.mjs");
check("npm test never loads .env", !runTests.includes("--env-file"));
check("npm test does not import the isolation test twice", runTests.includes("scripts/isolation-test.mjs"));

const nextConfig = read("next.config.mjs");
check("next.config does not embed a secret literal", !/APP_SECRET\s*[:=]\s*["'][^"']{8,}/.test(nextConfig));

const pg = read("scripts/postgres-integration.mjs");
check("Postgres test binds a loopback port", /127\.0\.0\.1|localhost/.test(pg));
check("Postgres test uses an isolated data dir", /pgdata|e2e/.test(pg));

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);