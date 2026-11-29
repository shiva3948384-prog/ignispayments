// Tiny in-process rate limiter.
//
// A fixed window per key. Enough to blunt credential stuffing, signup spam and
// API abuse on a single instance. For a multi-instance deployment back this
// with a shared store (Redis) — the surface is intentionally one function.

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 20_000;

export type RateLimitResult = { allowed: boolean; retryAfterSec: number };

/** Record a hit for `key`; returns whether it is still within `limit`/`windowMs`. */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    if (buckets.size >= MAX_KEYS) prune(now);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count++;
  return { allowed: true, retryAfterSec: 0 };
}

function prune(now: number): void {
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  if (buckets.size >= MAX_KEYS) {
    let removed = 0;
    for (const k of buckets.keys()) {
      buckets.delete(k);
      if (++removed >= MAX_KEYS / 2) break;
    }
  }
}

/**
 * Client IP for limiter keys.
 *
 * Order matters. `cf-connecting-ip` is written by Cloudflare's edge and cannot
 * be set/spoofed by the client, so it is authoritative when we run on Workers.
 * `x-forwarded-for` is caller-controlled (anyone can send
 * `X-Forwarded-For: <random>` per request), so using it first would let an
 * attacker rotate the limiter key and bypass rate limits entirely. It is only
 * a last-resort fallback for local dev behind a plain proxy.
 */
export function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;

  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    // Right-most entry is the one appended by the closest proxy.
    const last = xff.split(",").pop()?.trim();
    if (last) return last;
  }
  return "unknown";
}

// ---------------------------------------------------------------------------
// request guard (shared by the edge worker and the API routes)
// ---------------------------------------------------------------------------
//
// A layered, cheap first line of defence that runs BEFORE a request reaches any
// route handler. It is deliberately heuristic and silent: nothing it does
// reveals whether the caller tripped a rule ("security by obscurity" is a red
// herring — the value here is that obvious scanners/honeypots are cheap to
// reject, so they never reach the database).
//
// The pieces live in this module and are wired together by `worker.ts` (the
// global entry point), the login routes and the API auth layer, so the same
// state is shared no matter which request triggers it.

/** User agents that are unambiguously attack tooling, not browsers/bots we want. */
const ATTACK_UA_MARKERS = [
  "sqlmap",
  "nikto",
  "nmap",
  "masscan",
  "nuclei",
  "acunetix",
  "nessus",
  "openvas",
  "w3af",
  "dirbuster",
  "gobuster",
  "feroxbuster",
  "wfuzz",
  "ffuf",
  "hydra",
  "havij",
  "netsparker",
  "commix",
  "zgrab",
  "xray",
  "metasploit",
  "wpscan",
  "joomscan",
  "droopescan",
  "corscanner",
];

/**
 * Paths that only ever exist on a misconfigured or actively-attacked server.
 * Requests to these are never legitimate, so they are answered with a plain
 * 404 and a strike is recorded against the caller.
 */
const TRAP_PATHS = [
  "/.env",
  "/.git",
  "/.svn",
  "/.hg",
  "/.aws",
  "/.ssh",
  "/.docker",
  "/.ds_store",
  "/wp-login",
  "/wp-admin",
  "/wp-content",
  "/wp-config",
  "/xmlrpc.php",
  "/phpmyadmin",
  "/pma",
  "/adminer",
  "/cgi-bin",
  "/actuator",
  "/server-status",
  "/telescope",
  "/vendor/phpunit",
  "/node_modules/",
  "/.vscode",
  "/config.php",
  "/.ftpconfig",
];

const SAFE_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** True when the User-Agent names a known attack tool. */
export function isAttackUserAgent(ua: string | null): boolean {
  if (!ua) return false;
  const u = ua.toLowerCase();
  return ATTACK_UA_MARKERS.some((marker) => u.includes(marker));
}

/** True when the URL path probes something that is never a real route here. */
export function isTrapPath(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return TRAP_PATHS.some((trap) => p === trap || p.startsWith(trap));
}

/** True when the HTTP method is one this site ever accepts. */
export function isAllowedMethod(method: string): boolean {
  return SAFE_METHODS.has(method.toUpperCase());
}

/**
 * Cheap suspicion score (0 = pristine). Signals that are individually weak but
 * together describe an automated prober rather than a real browser or a normal
 * API client.
 */
export function suspectScore(req: Request): number {
  let score = 0;
  const ua = req.headers.get("user-agent");
  if (!ua || !ua.trim()) score += 2; // real browsers always send one
  if (!req.headers.get("accept")) score += 1;
  if (ua && ua.length > 400) score += 1; // absurdly long UA = fuzz payload

  let path = "";
  try {
    path = new URL(req.url).pathname.toLowerCase();
  } catch {
    /* ignore */
  }
  if (path.includes("..") || path.includes("%00") || path.includes("//")) score += 2;
  if (path.includes("<script") || path.includes("union select") || path.includes("' or ")) {
    score += 3;
  }
  return score;
}

// Strike bookkeeping: a small, bounded, per-isolate tally so repeated abuse
// escalates to a timed block instead of only per-request limits.
type Strike = { score: number; blockedUntil: number; lastAt: number };

const strikes = new Map<string, Strike>();
const MAX_STRIKE_KEYS = 20_000;
const STRIKE_WINDOW_MS = 10 * 60_000;
const STRIKE_BLOCK_MS = 15 * 60_000;
const STRIKE_THRESHOLD = 12;

/** Record a strike (weight) against `key`. Enough strikes opens a block. */
export function noteStrike(key: string, weight = 1, now = Date.now()): void {
  if (strikes.size >= MAX_STRIKE_KEYS) pruneStrikes(now);
  const s = strikes.get(key);
  if (!s || now - s.lastAt > STRIKE_WINDOW_MS) {
    strikes.set(key, {
      score: weight,
      blockedUntil: weight >= STRIKE_THRESHOLD ? now + STRIKE_BLOCK_MS : 0,
      lastAt: now,
    });
    return;
  }
  s.score += weight;
  s.lastAt = now;
  if (s.score >= STRIKE_THRESHOLD) s.blockedUntil = now + STRIKE_BLOCK_MS;
}

/** Seconds left on an active block for `key`, or 0 when not blocked. */
export function strikeBlockRemaining(key: string, now = Date.now()): number {
  const s = strikes.get(key);
  if (!s || s.blockedUntil <= now) return 0;
  return Math.ceil((s.blockedUntil - now) / 1000);
}

function pruneStrikes(now: number): void {
  for (const [k, s] of strikes) {
    if (s.blockedUntil <= now && now - s.lastAt > STRIKE_WINDOW_MS) strikes.delete(k);
  }
  if (strikes.size >= MAX_STRIKE_KEYS) {
    let removed = 0;
    for (const k of strikes.keys()) {
      strikes.delete(k);
      if (++removed >= MAX_STRIKE_KEYS / 2) break;
    }
  }
}
