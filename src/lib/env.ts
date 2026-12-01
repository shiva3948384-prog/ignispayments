import { validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export type EnvIssue = {
  level: "error" | "warn";
  key: string;
  message: string;
};

export type EnvReport = {
  ok: boolean;
  errors: EnvIssue[];
  warnings: EnvIssue[];
};

/** Positive-integer knobs injected into the environment (all optional). */
const NUMERIC_KEYS = [
  "WATCHER_INTERVAL_MS",
  "BTC_FEE_SAT_PER_BYTE",
  "LTC_FEE_SAT_PER_BYTE",
  "BCH_FEE_SAT_PER_BYTE",
  "DOGE_FEE_SAT_PER_BYTE",
  "TRON_FEE_BUFFER_SUN",
  "TRON_FEE_LIMIT_SUN",
  "TON_FEE_BUFFER_NANO",
] as const;

const PLACEHOLDER_SECRETS = ["dev-only", "change-me", "changeme", "secret"];

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function isLocalhost(value: string): boolean {
  try {
    const host = new URL(value).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Pure environment check. No side effects, no DB access — safe to unit test.
 *
 * Returns every problem it finds instead of bailing on the first, so an
 * operator fixing a broken deploy sees the whole list at once.
 */
export function checkEnv(
  env: NodeJS.ProcessEnv = process.env,
): EnvReport {
  const errors: EnvIssue[] = [];
  const warnings: EnvIssue[] = [];
  const err = (key: string, message: string) =>
    errors.push({ level: "error", key, message });
  const warn = (key: string, message: string) =>
    warnings.push({ level: "warn", key, message });

  const read = (key: string): string => (env[key] ?? "").trim();

  // --- Required: database ---------------------------------------------------
  const dbUrl = read("DATABASE_URL");
  if (!dbUrl) {
    err("DATABASE_URL", "is required (e.g. a Postgres or SQLite connection string).");
  } else if (
    !dbUrl.startsWith("postgres://") &&
    !dbUrl.startsWith("postgresql://") &&
    !dbUrl.startsWith("file:")
  ) {
    warn(
      "DATABASE_URL",
      "does not look like a Postgres or SQLite URL — double-check it.",
    );
  }

  // --- Required: public base URL --------------------------------------------
  const appUrl = read("APP_URL");
  if (!appUrl) {
    err("APP_URL", "is required so checkout links and webhooks point at this server.");
  } else if (!isHttpUrl(appUrl)) {
    err("APP_URL", "must be a valid http(s) URL.");
  } else if (isLocalhost(appUrl)) {
    warn(
      "APP_URL",
      "points at localhost — set the public https URL in production.",
    );
  }

  // --- Required: session secret ---------------------------------------------
  const secret = read("APP_SECRET");
  if (!secret) {
    err("APP_SECRET", "is required to sign session cookies.");
  } else if (PLACEHOLDER_SECRETS.some((p) => secret.toLowerCase().includes(p))) {
    warn("APP_SECRET", "is still a placeholder — generate a strong random value.");
  } else if (secret.length < 32) {
    warn("APP_SECRET", "is short — use at least 32 characters of entropy.");
  }

  // --- Required: master wallet seed -----------------------------------------
  const mnemonic = read("WALLET_MNEMONIC");
  if (!mnemonic) {
    err("WALLET_MNEMONIC", "is required — every deposit address derives from it.");
  } else if (!validateMnemonic(mnemonic, wordlist)) {
    err("WALLET_MNEMONIC", "is not a valid BIP39 mnemonic (12/24 words).");
  }

  // --- Optional: network ----------------------------------------------------
  const network = read("NETWORK");
  if (network && network !== "mainnet" && network !== "testnet") {
    warn("NETWORK", `is "${network}"; expected "mainnet" or "testnet".`);
  }

  // --- Optional: operator admin console -------------------------------------
  const adminPw = read("ADMIN_PASSWORD");
  if (adminPw) {
    if (PLACEHOLDER_SECRETS.some((p) => adminPw.toLowerCase().includes(p))) {
      warn("ADMIN_PASSWORD", "looks like a placeholder — use a strong random value.");
    } else if (adminPw.length < 12) {
      warn("ADMIN_PASSWORD", "is short — use at least 12 characters of entropy.");
    }
  }

  // --- Optional: boolean flags ----------------------------------------------
  for (const key of ["WATCHER_ENABLED", "SWEEP_ENABLED", "MULTI_CURRENCY_ENABLED"] as const) {
    const raw = env[key];
    if (raw === undefined || env[key] === "") continue;
    const v = String(raw).trim().toLowerCase();
    if (v !== "true" && v !== "false") {
      warn(key, `is "${raw}"; expected "true" or "false".`);
    }
  }

  // --- Optional: numeric knobs ----------------------------------------------
  for (const key of NUMERIC_KEYS) {
    const raw = read(key);
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
      warn(key, `is "${raw}"; expected a positive integer.`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function formatEnvReport(report: EnvReport): string {
  const lines: string[] = [];
  for (const i of report.errors) lines.push(`  ✗ ${i.key}: ${i.message}`);
  for (const i of report.warnings) lines.push(`  ! ${i.key}: ${i.message}`);
  return lines.join("\n");
}

/**
 * Validate the environment and (in production) refuse to boot on hard errors.
 *
 * In development every issue is only logged, so `next dev` still comes up while
 * you are still filling in `.env`. In production a missing/!invalid secret or
 * mnemonic is fatal — better to fail loudly than to serve a half-broken gateway.
 */
export function validateEnvOrThrow(
  env: NodeJS.ProcessEnv = process.env,
): EnvReport {
  const report = checkEnv(env);

  for (const w of report.warnings) {
    console.warn(`[env] warning: ${w.key}: ${w.message}`);
  }

  if (!report.ok) {
    const detail = formatEnvReport({ ok: false, errors: report.errors, warnings: [] });
    if (env.NODE_ENV === "production") {
      throw new Error(`Invalid environment configuration:\n${detail}`);
    }
    console.error(
      `[env] configuration problems (continuing because NODE_ENV != production):\n${detail}`,
    );
  } else {
    console.log("[env] configuration OK");
  }

  return report;
}
