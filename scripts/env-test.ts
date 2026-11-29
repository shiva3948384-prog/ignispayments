// Environment-validation unit tests (offline).
//
//   npx tsx scripts/env-test.ts   (or: npm run env-test)
//
// Proves the startup guard accepts a correct configuration and rejects the
// mistakes that would otherwise leave a gateway half-broken in production.

import { checkEnv, validateEnvOrThrow } from "../src/lib/env";

const VALID_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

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

function keysOf(report: ReturnType<typeof checkEnv>): string[] {
  return report.errors.map((i) => i.key);
}

// ---- empty environment -----------------------------------------------------
{
  const r = checkEnv({} as NodeJS.ProcessEnv);
  const keys = keysOf(r);
  check("empty env is not ok", r.ok === false);
  check(
    "empty env flags all required keys",
    ["DATABASE_URL", "APP_URL", "APP_SECRET", "WALLET_MNEMONIC"].every((k) =>
      keys.includes(k),
    ),
    `got ${keys.join(",")}`,
  );
}

// ---- a fully valid environment ---------------------------------------------
const good: NodeJS.ProcessEnv = {
  DATABASE_URL: "postgresql://user:pass@db:5432/cryptopay",
  APP_URL: "https://pay.example.com",
  APP_SECRET: "9f2c1a7e4b8d3f60a1c2e5d7b9f0a3c6e8d1b4f7a2c5e8d1b4f7a2c5e8d1b4f7",
  WALLET_MNEMONIC: VALID_MNEMONIC,
  NETWORK: "mainnet",
  SWEEP_ENABLED: "false",
};
{
  const r = checkEnv(good);
  check("valid env is ok", r.ok === true, JSON.stringify(r.errors));
  check("valid env has no warnings", r.warnings.length === 0, JSON.stringify(r.warnings));
}

// ---- invalid mnemonic ------------------------------------------------------
{
  const r = checkEnv({ ...good, WALLET_MNEMONIC: "not a real mnemonic at all" });
  check("bad mnemonic is an error", keysOf(r).includes("WALLET_MNEMONIC"));
  check("bad mnemonic fails overall", r.ok === false);
}

// ---- placeholder secret warns but does not fail ----------------------------
{
  const r = checkEnv({ ...good, APP_SECRET: "dev-only-change-me" });
  check("placeholder secret still ok", r.ok === true);
  check(
    "placeholder secret warns",
    r.warnings.some((w) => w.key === "APP_SECRET"),
  );
}

// ---- localhost APP_URL warns -------------------------------------------------
{
  const r = checkEnv({ ...good, APP_URL: "http://localhost:3000" });
  check("localhost APP_URL still ok", r.ok === true);
  check(
    "localhost APP_URL warns",
    r.warnings.some((w) => w.key === "APP_URL"),
  );
}

// ---- non-URL APP_URL is an error -------------------------------------------
{
  const r = checkEnv({ ...good, APP_URL: "pay.example.com" });
  check("non-URL APP_URL errors", keysOf(r).includes("APP_URL"));
}

// ---- bad numeric knob warns ------------------------------------------------
{
  const r = checkEnv({ ...good, BTC_FEE_SAT_PER_BYTE: "-3" });
  check("bad numeric knob still ok", r.ok === true);
  check(
    "bad numeric knob warns",
    r.warnings.some((w) => w.key === "BTC_FEE_SAT_PER_BYTE"),
  );
}

// ---- bad boolean flag warns ------------------------------------------------
{
  const r = checkEnv({ ...good, WATCHER_ENABLED: "yes" });
  check(
    "bad boolean flag warns",
    r.warnings.some((w) => w.key === "WATCHER_ENABLED"),
  );
}

// ---- admin password warns but is optional ----------------------------------
{
  const r1 = checkEnv({ ...good, ADMIN_PASSWORD: "short" });
  check("short ADMIN_PASSWORD warns", r1.warnings.some((w) => w.key === "ADMIN_PASSWORD"));
  check("short ADMIN_PASSWORD is not an error", r1.ok === true);
  const r2 = checkEnv({ ...good, ADMIN_PASSWORD: "dev-only-change-me" });
  check("placeholder ADMIN_PASSWORD warns", r2.warnings.some((w) => w.key === "ADMIN_PASSWORD"));
  const r3 = checkEnv({ ...good, ADMIN_PASSWORD: "Kx9p2Qz7Lm4Vn8Rt6Wy3" });
  check("strong ADMIN_PASSWORD is clean", !r3.warnings.some((w) => w.key === "ADMIN_PASSWORD"));
}

// ---- validateEnvOrThrow: production refuses to boot ------------------------
{
  let threw = false;
  try {
    validateEnvOrThrow({ ...good, WALLET_MNEMONIC: "", NODE_ENV: "production" } as NodeJS.ProcessEnv);
  } catch {
    threw = true;
  }
  check("production throws on invalid env", threw === true);
}

// ---- validateEnvOrThrow: development continues -----------------------------
{
  let threw = false;
  try {
    validateEnvOrThrow({ NODE_ENV: "development" } as NodeJS.ProcessEnv);
  } catch {
    threw = true;
  }
  check("development does not throw on invalid env", threw === false);
}

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
