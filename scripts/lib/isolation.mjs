// Shared development/production isolation helpers.
//
// The working folder contains a real `.env` (production Supabase URL, mainnet
// mnemonic, service-role key). Nothing here is allowed to leak those values into
// a test or an E2E run. Every harness imports this module instead of maintaining
// its own copy-pasted "strip these keys" list.
//
// Pure functions only: no I/O, no process mutation. Safe to unit test.

/** Environment keys that must never reach a test/E2E/build process. */
export const PRODUCTION_ENV_KEYS = Object.freeze([
  "DATABASE_URL",
  "APP_URL",
  "APP_SECRET",
  "WALLET_MNEMONIC",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SECRET_KEY",
  "RATE_LIMIT_STORE",
  "IGNIS_EDGE",
  "CAPTCHA_ENABLED",
  "ADMIN_EMAIL",
  "ADMIN_PASSWORD",
  "WATCHER_ENABLED",
  "SWEEP_ENABLED",
  "SWAP_ENABLED",
  "AUTO_PAYOUT_ENABLED",
  "CF_API_TOKEN",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "STRIPE_SECRET_KEY",
]);

const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

/** True for a throw-away SQLite file URL (`file:...`). */
export function isFileDatabaseUrl(value) {
  return typeof value === "string" && /^file:/i.test(value.trim());
}

/** True when a Postgres URL points at a loopback / local host. */
export function isLocalPostgresUrl(value) {
  if (typeof value !== "string") return false;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (!/^postgres(ql)?:$/i.test(url.protocol)) return false;
  return LOCAL_DB_HOSTS.has(url.hostname);
}

/** True for any database URL that is local and disposable. */
export function isLocalDatabaseUrl(value) {
  return isFileDatabaseUrl(value) || isLocalPostgresUrl(value);
}

/** True when a database URL points at a remote (production-like) host. */
export function isRemoteDatabaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  if (isFileDatabaseUrl(value)) return false;
  return !isLocalPostgresUrl(value);
}

/** Copy `env`, deleting every key that could reach production. */
export function stripProductionEnv(env = process.env) {
  const out = { ...env };
  for (const key of PRODUCTION_ENV_KEYS) delete out[key];
  return out;
}

/**
 * Build the synthetic environment used by the browser/rate-limit harnesses.
 * Production keys are removed first, then explicit synthetic values are set.
 */
export function syntheticE2eEnv(env, overrides = {}) {
  return {
    ...stripProductionEnv(env),
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    WATCHER_ENABLED: "false",
    SWEEP_ENABLED: "false",
    SWAP_ENABLED: "false",
    AUTO_PAYOUT_ENABLED: "false",
    CAPTCHA_ENABLED: "false",
    IGNIS_EDGE: "",
    ...overrides,
  };
}

export class IsolationError extends Error {
  constructor(message) {
    super(message);
    this.name = "IsolationError";
  }
}

/**
 * Refuse to continue when a harness would talk to a remote database.
 *
 * @param {NodeJS.ProcessEnv|Record<string,string|undefined>} env
 * @param {{ allowRemote?: boolean, context?: string }} [options]
 */
export function assertIsolatedDatabase(env, options = {}) {
  const { allowRemote = false, context = "process" } = options;
  const url = env.DATABASE_URL;
  if (!url) return;
  if (allowRemote) return;
  if (isRemoteDatabaseUrl(url)) {
    throw new IsolationError(
      `${context}: refusing to run against a remote DATABASE_URL. ` +
        "Use an isolated SQLite file or a loopback Postgres cluster.",
    );
  }
}

/** Safe, secret-free summary for reports and logs. */
export function describeEnv(env = process.env) {
  const url = env.DATABASE_URL ?? "";
  let dbKind = "unset";
  if (isFileDatabaseUrl(url)) dbKind = "sqlite-file";
  else if (isLocalPostgresUrl(url)) dbKind = "postgres-local";
  else if (isRemoteDatabaseUrl(url)) dbKind = "postgres-remote";
  const present = PRODUCTION_ENV_KEYS.filter((k) => Boolean(env[k]));
  return {
    nodeEnv: env.NODE_ENV ?? "unset",
    database: dbKind,
    productionLikeKeysPresent: present,
  };
}