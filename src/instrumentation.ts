// Next.js runs this once when the server boots (both `next dev` and `next start`).
// We use it to validate the environment and launch the on-chain payment watcher
// in-process.
//
// For horizontally-scaled production deployments you usually do NOT want every
// web instance watching the chain — instead run `npm run worker` as a single
// background process and set WATCHER_ENABLED=false on the web instances.

export async function register(): Promise<void> {
  // The Cloudflare Worker deployment must not run this: it uses Supabase REST
  // (not Prisma), and on-chain reads there happen on demand — the hosted
  // checkout polls /api/pay/[id] while a buyer has it open (plus the buyer's
  // "check now" button). No background watcher runs on the edge, so nothing is
  // scanned when no checkout page is open. `IGNIS_EDGE` is set as a plain
  // Worker variable in wrangler.jsonc.
  if (process.env.IGNIS_EDGE === "1") return;

  // Only the Node.js runtime can reach the chains and the database.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // Don't do any of this during `next build`.
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  // Fail fast on a broken configuration. In production a missing/invalid
  // APP_SECRET or WALLET_MNEMONIC throws here (refusing to serve); in
  // development it only logs so `next dev` still comes up.
  const { validateEnvOrThrow } = await import("./lib/env");
  validateEnvOrThrow();

  // Install the error-tracking sink (no-op unless ERROR_TRACKING_DSN is set).
  const { installErrorTracking } = await import("./lib/error-tracker");
  installErrorTracking();

  const { startWatcher } = await import("./lib/watcher/scheduler");
  startWatcher();
}

/**
 * Next.js request-error hook (stable in Next 15). Every server-render / route
 * error passes through here, so the sanitized error is captured even when the
 * framework turns it into a 500 response. The Cloudflare Worker entry also
 * captures unhandled errors and 5xx responses, so both runtimes are covered.
 */
export async function onRequestError(
  err: unknown,
  request: { path?: string; method?: string },
  context: { routerKind?: string; routePath?: string; routeType?: string },
): Promise<void> {
  // On the Cloudflare Worker the entry (`worker.ts`) already captures unhandled
  // errors and 5xx responses; skip here so one error is not counted twice.
  if (process.env.IGNIS_EDGE === "1") return;
  const { captureError, installErrorTracking } = await import("./lib/error-tracker");
  installErrorTracking();
  captureError(err, {
    scope: "next_on_request_error",
    method: request?.method ?? "",
    path: request?.path ?? "",
    router: context?.routerKind ?? "",
    route: context?.routePath ?? "",
    route_type: context?.routeType ?? "",
  });
}
