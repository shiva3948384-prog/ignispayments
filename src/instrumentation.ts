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

  const { startWatcher } = await import("./lib/watcher/scheduler");
  startWatcher();
}
