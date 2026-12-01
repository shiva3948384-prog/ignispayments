// =============================================================================
// AUDIT-ONLY — fail-safe environment guard (Round 3). NOT wired into live paths.
// =============================================================================
//
// The repository still ships `SWAP_ENABLED=true` and `AUTO_PAYOUT_ENABLED=true`
// in wrangler.jsonc (correct for the gated production deploy, dangerous for an
// audit run). This guard is the single check the isolated harnesses call before
// touching money code:
//
//   assertSimulationOnly(process.env)
//
// It fails CLOSED. Missing configuration is unsafe, not "default allow":
//   * `AUDIT_SIMULATION=1` is required outside production;
//   * `NODE_ENV=production` is rejected unless explicitly overridden by an
//     authorised operator label (and even then, live flags must be off);
//   * `SWAP_ENABLED=true` / `AUTO_PAYOUT_ENABLED=true` are rejected while the
//     live gates are closed;
//   * `ENABLE_LIVE_WITHDRAWALS=true` / `ENABLE_LIVE_PAYOUTS=true` are rejected;
//   * a non-loopback DATABASE_URL is rejected;
//   * `MOCK_PROVIDERS=1` is required so no real provider adapter is selected.
//
// This module does not disable production. It refuses to let an *audit* run
// proceed when the environment looks live. The live entry points remain gated
// by the external review requirements (XR-01/XR-12/XR-13).

export interface SafetyEnvironment {
  NODE_ENV?: string;
  AUDIT_SIMULATION?: string;
  MOCK_PROVIDERS?: string;
  /** Explicit operator label that permits an audit run under NODE_ENV=production. */
  AUDIT_OPERATOR_APPROVED_PRODUCTION?: string;
  SWAP_ENABLED?: string;
  AUTO_PAYOUT_ENABLED?: string;
  ENABLE_LIVE_WITHDRAWALS?: string;
  ENABLE_LIVE_PAYOUTS?: string;
  ENABLE_LIVE_REFUNDS?: string;
  DATABASE_URL?: string;
  CHANGENOW_API_KEY?: string;
  NOWPAYMENTS_API_KEY?: string;
  BNB_HOT_WALLET_PRIVATE_KEY?: string;
  TRON_HOT_WALLET_PRIVATE_KEY?: string;
  [key: string]: string | undefined;
}

export interface SafetyReport {
  safe: boolean;
  reasons: string[];
  warnings: string[];
  liveFlags: string[];
  mockProviders: boolean;
}

export class UnsafeEnvironmentError extends Error {
  constructor(
    public readonly reasons: string[],
    public readonly warnings: string[] = [],
  ) {
    super(`UNSAFE_AUDIT_ENVIRONMENT: ${reasons.join("; ")}`);
    this.name = "UnsafeEnvironmentError";
  }
}

function truthy(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost");
}

/**
 * Accept only loopback/file/localhost databases for audit work. A remote host
 * (including a disguised userinfo host) is rejected.
 */
export function isLoopbackDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith("file:")) return true;
  if (/^(postgres|postgresql|mysql|redis|rediss):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return isLoopbackHost(parsed.hostname);
    } catch {
      return false;
    }
  }
  return false;
}

const LIVE_FLAG_KEYS = [
  "SWAP_ENABLED",
  "AUTO_PAYOUT_ENABLED",
  "ENABLE_LIVE_WITHDRAWALS",
  "ENABLE_LIVE_PAYOUTS",
  "ENABLE_LIVE_REFUNDS",
] as const;

const CREDENTIAL_KEYS = [
  "CHANGENOW_API_KEY",
  "NOWPAYMENTS_API_KEY",
  "BNB_HOT_WALLET_PRIVATE_KEY",
  "TRON_HOT_WALLET_PRIVATE_KEY",
] as const;

/**
 * Inspect an environment without throwing. Use in tests and in deploy guards.
 */
export function inspectSafety(env: SafetyEnvironment): SafetyReport {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const simulation = truthy(env.AUDIT_SIMULATION);
  const mockProviders = truthy(env.MOCK_PROVIDERS);

  // A production NODE_ENV is blocked unless an authorised operator has set the
  // explicit approval label. `AUDIT_SIMULATION=1` alone is NOT enough: it says
  // "this is a simulation", not "production is expected here".
  if (
    env.NODE_ENV === "production" &&
    env.AUDIT_OPERATOR_APPROVED_PRODUCTION !== "1"
  ) {
    reasons.push("PRODUCTION_NODE_ENV");
  }
  if (!simulation) {
    reasons.push("AUDIT_SIMULATION_NOT_SET");
  }
  if (!mockProviders) {
    reasons.push("MOCK_PROVIDERS_NOT_SET");
  }

  const liveFlags: string[] = [];
  for (const key of LIVE_FLAG_KEYS) {
    if (truthy(env[key])) {
      liveFlags.push(key);
      reasons.push(`LIVE_FLAG_ENABLED:${key}`);
    }
  }

  if (env.DATABASE_URL && !isLoopbackDatabaseUrl(env.DATABASE_URL)) {
    reasons.push("NON_LOOPBACK_DATABASE_URL");
  }

  for (const key of CREDENTIAL_KEYS) {
    if (env[key] && env[key]!.trim().length > 0) {
      // Presence alone is not fatal (a secret store may hold it), but it is a
      // strong warning: an audit run must never select that adapter.
      warnings.push(`LIVE_CREDENTIAL_PRESENT:${key}`);
    }
  }

  return {
    safe: reasons.length === 0,
    reasons,
    warnings,
    liveFlags,
    mockProviders,
  };
}

/**
 * Throw unless the environment is unambiguously an isolated simulation.
 * Call this at the top of every money-touching audit harness.
 */
export function assertSimulationOnly(env: SafetyEnvironment): SafetyReport {
  const report = inspectSafety(env);
  if (!report.safe) throw new UnsafeEnvironmentError(report.reasons, report.warnings);
  return report;
}

/**
 * The required shape of a test environment. Exported so a CI job can assert it
 * instead of copy-pasting strings.
 */
export const SIMULATION_ENV: Record<string, string> = {
  NODE_ENV: "test",
  AUDIT_SIMULATION: "1",
  MOCK_PROVIDERS: "1",
  SWAP_ENABLED: "false",
  AUTO_PAYOUT_ENABLED: "false",
  ENABLE_LIVE_WITHDRAWALS: "false",
  ENABLE_LIVE_PAYOUTS: "false",
  ENABLE_LIVE_REFUNDS: "false",
};