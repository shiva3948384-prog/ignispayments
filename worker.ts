/*
 * Cloudflare Worker entry point for the IgnisPayments edge deployment.
 *
 * `@opennextjs/cloudflare` generates `.open-next/worker.js` with a `fetch`
 * handler only. This file re-uses that handler and adds a `scheduled` handler so
 * Cron Triggers have something to invoke.
 *
 * AUDIT CORRECTION (Round 2, F-18): the previous note said this file was "only a
 * lightweight heartbeat" and that the on-chain sweep does not run here. That was
 * wrong and dangerously reassuring. The `scheduled` handler actually invokes:
 *
 *   * the edge heartbeat (REST ping);
 *   * due merchant webhook retries (`processDueDeliveries`);
 *   * the consolidation/sweep tick (`runConsolidationTick`) — moves confirmed
 *     USDT-BEP20 deposits to the operator address;
 *   * the convert/swap tick (`runSwapTick`) — converts non-settlement deposits;
 *   * the auto-payout tick (`runPayoutTick`) — pays merchants when
 *     `AUTO_PAYOUT_ENABLED=true`;
 *   * the operator-profit forward (`forwardOperatorProfit`).
 *
 * Each is wrapped in its own try/catch and bounded to a tiny batch because
 * Workers Free caps CPU per invocation (HTTP and cron) at 10 ms. The
 * chain *watcher* (deposit detection) still runs on GitHub Actions, not here.
 *
 * LIVE FINANCIAL EXECUTION IS BLOCKED (XR-12). The flags that gate these paths
 * must remain off until independent specialist review and authorized operator
 * approval. Do not read this comment as approval to enable them.
 *
 * F-20 (fixed): this file used to carry a blanket `// @ts-nocheck` because the
 * generated `.open-next/worker.js` has no `.d.ts` until `cf:typegen`. That is
 * gone. The few bindings this entry point touches are typed locally (see
 * `WorkerEnv` / `WorkerContext` / `ScheduledEvent` below), so `tsc` checks the
 * guard and cron paths. The only remaining suppression is a one-line
 * `@ts-ignore` on each import of the generated module (see the imports below),
 * because `.open-next/` does not exist in a clean checkout. Do NOT reintroduce a
 * file-wide exemption here.
 */
// The generated OpenNext handler only exists after `cf:build` / `cf:typegen`
// (`.open-next/` is gitignored), so a clean `tsc` / `next build` cannot resolve
// it. Suppress ONLY this import line; every other line in this file stays
// type-checked (F-20). Do not widen this to a file-wide @ts-nocheck.
// @ts-ignore -- generated module has no stable declaration until cf:typegen
import { default as handler } from "./.open-next/worker.js";
import { restPing } from "./src/lib/rest";
import { recordCronRun } from "./src/lib/edge-hb";
import { processDueDeliveries } from "./src/lib/webhooks";
import { runConsolidationTick } from "./src/lib/sweep/consolidate";
import { runSwapTick } from "./src/lib/convert/tick";
import { runPayoutTick, forwardOperatorProfit } from "./src/lib/payout";
import { runPayinTick } from "./src/lib/payin/poll";
import {
  clientIp,
  rateLimit,
  isTrapPath,
  isAttackUserAgent,
  isAllowedMethod,
  suspectScore,
  noteStrike,
  strikeBlockRemaining,
} from "./src/lib/ratelimit";
import { logEvent, requestIdFrom, safePath, maskIpForLog } from "./src/lib/log";
import { captureError, installErrorTracking } from "./src/lib/error-tracker";

/*
 * Minimal local types for the Worker bindings. The generated
 * `.open-next/worker.js` has no declarations, so these are deliberately narrow:
 * they describe only what this entry point touches. They are NOT a substitute
 * for the full generated types, but they stop untyped parameters from silently
 * spreading `any` through the guard.
 */
type WorkerEnv = Record<string, string | undefined>;
interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}
interface ScheduledEvent {
  readonly scheduledTime: number;
  readonly cron: string;
  noRetry?(): void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Deliveries per cron run. Small on purpose: the Free plan caps CPU at 10 ms
// per invocation, and this is mostly network wait.
const WEBHOOKS_PER_RUN = 10;

// Requests per minute per IP across the whole site. Generous enough that a
// real buyer opening checkout (polls every 3 s) or a busy API backend (one
// invoice per order) is never touched, tight enough that a flood is cut off
// before it reaches the database. Per-API-key limits live in api-auth.ts.
const GUARD_RATE_LIMIT = 1200;
const GUARD_RATE_WINDOW_MS = 60_000;

// Extra latency (ms) added to requests that are already known-bad. Keeps
// attackers busy without ever touching legitimate traffic.
const GUARD_TARPIT_MS = 300;

const GUARD_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-permitted-cross-domain-policies": "none",
  // Pin browsers to HTTPS so an old http:// link can never downgrade again.
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

// Canonical host. Any request to the `www.` alias is permanently redirected
// here (Cloudflare also proxies www as a custom domain for this Worker, so the
// redirect happens at the edge before Next.js runs).
const CANONICAL_HOST = "ignispayments.in";

function canonicalRedirect(request: Request) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();

  // Workers terminate TLS at the edge, so the scheme in `request.url` can be
  // normalised away. Read the scheme the *client* actually used instead.
  let clientScheme = null;
  const visitor = request.headers.get("cf-visitor");
  if (visitor) {
    try {
      clientScheme = JSON.parse(visitor).scheme;
    } catch {
      /* ignore malformed header */
    }
  }
  if (!clientScheme) {
    const xfp = request.headers.get("x-forwarded-proto");
    if (xfp) clientScheme = xfp.split(",")[0].trim().toLowerCase();
  }

  const isWww = host === `www.${CANONICAL_HOST}`;
  const needsHttps = clientScheme === "http" || url.protocol === "http:";
  if (!isWww && !needsHttps) return null;

  if (isWww) url.hostname = CANONICAL_HOST;
  url.protocol = "https:";
  url.port = "";
  return new Response(null, {
    status: 301,
    headers: { location: url.toString() },
  });
}

/** A deliberately bland response so a probe learns nothing from it. */
function decoy(status: number) {
  return new Response(JSON.stringify({ error: "Not found" }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function withGuardHeaders(res: Response) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(GUARD_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

/**
 * The global guard. Runs before the Next.js handler for every request.
 *
 * Order (cheapest first):
 *   1. an already-blocked IP gets a decoy immediately;
 *   2. honeypot paths are 404'd and penalised;
 *   3. known attack tooling is tarpitted + 403'd;
 *   4. non-standard HTTP methods are rejected;
 *   5. a coarse per-IP flood ceiling is enforced;
 *   6. weak signals are tallied for future requests.
 *
 * It must NEVER be the reason the site is down, so every failure falls through
 * to the real handler untouched.
 */
async function guardedFetch(request: Request, env: WorkerEnv, ctx?: WorkerContext) {
  // www -> apex redirect runs first so the alias never reaches the app or the
  // guard (and so it works even if the DB is down).
  const redirect = canonicalRedirect(request);
  if (redirect) return redirect;

  try {
    const ip = clientIp(request);

    if (strikeBlockRemaining(ip) > 0) {
      await sleep(GUARD_TARPIT_MS);
      return decoy(403);
    }

    let pathname = "";
    try {
      pathname = new URL(request.url).pathname;
    } catch {
      return decoy(400);
    }

    if (isTrapPath(pathname)) {
      noteStrike(ip, 4);
      return decoy(404);
    }

    const ua = request.headers.get("user-agent");
    if (isAttackUserAgent(ua)) {
      noteStrike(ip, 4);
      await sleep(GUARD_TARPIT_MS);
      return decoy(403);
    }

    if (!isAllowedMethod(request.method)) {
      noteStrike(ip, 3);
      return decoy(405);
    }

    const flood = rateLimit(`guard:${ip}`, GUARD_RATE_LIMIT, GUARD_RATE_WINDOW_MS);
    if (!flood.allowed) {
      noteStrike(ip, 2);
      return new Response(JSON.stringify({ error: "Too many requests" }), {
        status: 429,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "retry-after": String(flood.retryAfterSec),
        },
      });
    }

    // Weak signals are tallied for future requests — but never for the API.
    // Backend integrations are authenticated and may legitimately omit browser
    // headers (User-Agent/Accept); penalising them would throttle real traffic.
    const isApi = pathname.startsWith("/api/");
    if (!isApi && suspectScore(request) >= 3) noteStrike(ip, 1);

    return withGuardHeaders(await handler.fetch(request, env, ctx));
  } catch (err) {
    // Guard must never take the site down.
    console.error("[guard] bypass:", errorMessage(err));
    captureError(
      err,
      { scope: "guard_bypass", method: request.method, path: safePath(request.url) },
      { waitUntil: (p) => ctx?.waitUntil?.(p) },
    );
    return handler.fetch(request, env, ctx);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wrap the guard + Next handler so every request emits exactly one structured
 * log line with a correlation id, status and duration, and the response carries
 * `x-request-id` back to the client for support. Profiling data is coarse on
 * purpose: Workers Free caps CPU, and this must stay cheap.
 */
async function loggedFetch(request: Request, env: WorkerEnv, ctx?: WorkerContext) {
  const started = Date.now();
  const requestId = requestIdFrom(request);
  let status = 0;

  // Install the error-tracking sink. Pass the Worker `env` bindings directly:
  // OpenNext populates `process.env` only *inside* the Next handler, i.e. after
  // this line runs, so on a cold isolate reading `process.env` here would miss
  // the DSN on the very first request. `env` already carries the secrets
  // (`ERROR_TRACKING_DSN`, ...). No-op unless a DSN is configured.
  installErrorTracking(env);

  try {
    const response = await guardedFetch(request, env, ctx);
    status = response.status;
    // A 5xx can come back as a Response without ever throwing (Next.js renders
    // an error page), so capture it explicitly — otherwise it would only be
    // visible as a log line.
    if (status >= 500) {
      captureError(
        new Error(`http_${status}`),
        {
          scope: "http_5xx",
          request_id: requestId,
          method: request.method,
          path: safePath(request.url),
          status,
        },
        { waitUntil: (p) => ctx?.waitUntil?.(p) },
      );
    }
    const headers = new Headers(response.headers);
    headers.set("x-request-id", requestId);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (err) {
    status = 500;
    logEvent("error", "http.unhandled", {
      request_id: requestId,
      method: request.method,
      path: safePath(request.url),
      error: errorMessage(err),
    });
    captureError(
      err,
      {
        scope: "http_unhandled",
        request_id: requestId,
        method: request.method,
        path: safePath(request.url),
      },
      { waitUntil: (p) => ctx?.waitUntil?.(p) },
    );
    throw err;
  } finally {
    logEvent(status >= 500 ? "error" : "info", "http.request", {
      request_id: requestId,
      method: request.method,
      path: safePath(request.url),
      status,
      duration_ms: Date.now() - started,
      ip: maskIpForLog(clientIp(request)),
    });
  }
}

export default {
  fetch: loggedFetch,

  async scheduled(_event: ScheduledEvent, _env: WorkerEnv, ctx: WorkerContext) {
    ctx.waitUntil(
      (async () => {
        try {
          const ping = await restPing();
          recordCronRun(ping.ok ? undefined : ping.error);
          console.log(
            `[cron] edge heartbeat rest_ok=${ping.ok} rest_ms=${ping.ms}` +
              (ping.error ? ` error=${ping.error}` : ""),
          );
        } catch (err) {
          recordCronRun(errorMessage(err));
          console.error("[cron] heartbeat failed:", errorMessage(err));
        }

        // Retry merchant webhooks whose backoff window has elapsed. The status
        // endpoint already fires the first attempt, so this is the safety net
        // for slow/failing merchant endpoints.
        try {
          const res = await processDueDeliveries(WEBHOOKS_PER_RUN, 3);
          if (res.attempted > 0) {
            console.log(
              `[cron] webhooks attempted=${res.attempted} ok=${res.succeeded} failed=${res.failed}`,
            );
          }
        } catch (err) {
          console.error("[cron] webhook retries failed:", errorMessage(err));
        }

        // Consolidate a few confirmed USDT-BEP20 deposits to the operator's
        // payout address. Small batch: Workers Free caps CPU at 10 ms, and the
        // heavy part is network wait, not signing.
        try {
          const c = await runConsolidationTick(2);
          if (c.attempted > 0) {
            console.log(
              `[cron] consolidation attempted=${c.attempted} sent=${c.sent} gas=${c.gas} skipped=${c.skipped}`,
            );
          }
        } catch (err) {
          console.error("[cron] consolidation failed:", errorMessage(err));
        }

        // Convert finished non-settlement deposits into USDT-BEP20 in the hot
        // wallet (BSC only until a bridge is wired up).
        try {
          const s = await runSwapTick(1);
          if (s.swapped > 0 || s.errors > 0) {
            console.log(
              `[cron] swap swapped=${s.swapped} held=${s.held} errors=${s.errors}`,
            );
          }
        } catch (err) {
          console.error("[cron] swap failed:", errorMessage(err));
        }

        // Poll cross-chain pay-in orders. No local chain scan is needed: the
        // provider reports when the USDT has been forwarded to settlement.
        try {
          const x = await runPayinTick(2);
          if (x.checked > 0 || x.errors > 0) {
            console.log(
              `[cron] payin checked=${x.checked} finished=${x.finished} errors=${x.errors}`,
            );
          }
        } catch (err) {
          console.error("[cron] payin failed:", errorMessage(err));
        }

        // Auto-withdraw: pay merchants their balance minus the gateway
        // commission from the hot wallet (opt-in via AUTO_PAYOUT_ENABLED).
        try {
          const p = await runPayoutTick(2);
          if (p.paid > 0 || p.errors > 0) {
            console.log(
              `[cron] payout paid=${p.paid} skipped=${p.skipped} errors=${p.errors} usdt=${p.paidUsd}`,
            );
          }
        } catch (err) {
          console.error("[cron] payout failed:", errorMessage(err));
        }

        // Forward the operator's share (gas + swap buffer and the 5% gateway
        // commission) to the admin payout address, leaving every merchant
        // balance untouched.
        try {
          const f = await forwardOperatorProfit();
          if (f.forwarded) {
            console.log(`[cron] operator forward ${f.amountUsd} USDT`);
          }
        } catch (err) {
          console.error("[cron] operator forward failed:", errorMessage(err));
        }
      })(),
    );
  },
};

// Re-exported so Wrangler can find OpenNext's Durable Objects (cache/queue).
// Same generated module as above; the suppression is scoped to this statement
// only, so a clean checkout still fails on any *other* type error here.
// @ts-ignore -- generated module has no stable declaration until cf:typegen
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
