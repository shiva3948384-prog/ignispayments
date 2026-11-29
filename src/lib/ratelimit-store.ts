// Pluggable, distributed rate limiting.
//
// The in-process limiter in `ratelimit.ts` is correct per instance but each
// Cloudflare isolate / server has its own memory, so a burst spread across
// instances sees a looser effective limit. This module adds a *shared* counter
// store so the limit is global.
//
// Two backends:
//   * `MemoryCounterStore` — one process, used by tests to model two app
//     instances sharing a store.
//   * `DbCounterStore`     — Supabase Postgres via an atomic SQL function
//     (`rate_limit_hit`). The function is defined in
//     `prisma/manual-2026-11-28e-rate-limit.sql` and must be applied by an
//     operator; it is NOT applied automatically.
//
// Safe failure: if the shared store is configured but unreachable (or the SQL
// function is missing), `checkRateLimit` logs once and falls back to the local
// in-process limiter. It never silently disables limiting.

import { rateLimit, type RateLimitResult } from "./ratelimit";
import { restConfigured, rpcCall } from "./rest";

export type CountResult = { count: number; resetAt: number };

export interface CounterStore {
  /** Atomically record one hit and return the new count and window end. */
  hit(key: string, windowMs: number, now: number): Promise<CountResult>;
}

/**
 * Pure fixed-window decision shared by every backend. Separated so it can be
 * unit-tested without any I/O.
 */
export function decide(count: number, limit: number, resetAt: number, now: number): RateLimitResult {
  if (count <= limit) return { allowed: true, retryAfterSec: 0 };
  return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
}

/** In-memory shared store (tests / single-process deployments). */
export class MemoryCounterStore implements CounterStore {
  private rows = new Map<string, { count: number; resetAt: number }>();

  async hit(key: string, windowMs: number, now: number): Promise<CountResult> {
    const row = this.rows.get(key);
    if (!row || row.resetAt <= now) {
      const fresh = { count: 1, resetAt: now + windowMs };
      this.rows.set(key, fresh);
      return { ...fresh };
    }
    row.count += 1;
    return { ...row };
  }
}

/** Postgres-backed store: one atomic call per hit. */
export class DbCounterStore implements CounterStore {
  async hit(key: string, windowMs: number, now: number): Promise<CountResult> {
    const res = await rpcCall<{ count: number; reset_at: string | number }>("rate_limit_hit", {
      p_key: key,
      p_window_ms: windowMs,
      p_now: new Date(now).toISOString(),
    });
    const row = Array.isArray(res.data) ? res.data[0] : res.data;
    if (!row) throw new Error("rate_limit_hit returned no row");
    const resetRaw = row.reset_at;
    const resetAt =
      typeof resetRaw === "number" ? resetRaw : new Date(String(resetRaw)).getTime();
    return { count: Number(row.count), resetAt: Number.isFinite(resetAt) ? resetAt : now + windowMs };
  }
}

let warnedOnce = false;

function sharedStoreEnabled(): boolean {
  return process.env.RATE_LIMIT_STORE === "db" && restConfigured();
}

let store: CounterStore | null = null;
// A store injected by tests takes precedence over the environment gate.
let injected: CounterStore | null = null;

function getStore(): CounterStore | null {
  if (injected) return injected;
  if (!sharedStoreEnabled()) return null;
  if (!store) store = new DbCounterStore();
  return store;
}

/**
 * Apply a rate limit through the configured shared store, falling back to the
 * local limiter if the store is unavailable. Always resolves to a decision.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  const shared = getStore();
  if (!shared) return rateLimit(key, limit, windowMs);

  try {
    const { count, resetAt } = await shared.hit(key, windowMs, now);
    return decide(count, limit, resetAt, now);
  } catch (err) {
    if (!warnedOnce) {
      warnedOnce = true;
      console.warn(
        "[ratelimit] shared store unavailable, falling back to in-process limiter:",
        (err as Error).message,
      );
    }
    return rateLimit(key, limit, windowMs);
  }
}

/** Test helper: reset the memoised store so env changes take effect. */
export function _resetSharedStoreForTests(): void {
  store = null;
  injected = null;
  warnedOnce = false;
}

/** Test helper: force a specific counter store (or null to clear it). */
export function _setStoreForTests(next: CounterStore | null): void {
  injected = next;
  warnedOnce = true; // silence the fallback warning during tests
}