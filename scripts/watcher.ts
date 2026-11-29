// Standalone watcher worker.
//
//   npm run worker        ->  node --env-file=.env --import tsx scripts/watcher.ts
//
// Runs the exact same tick loop as the in-process watcher, but as its own long
// lived process — ideal for production where the web tier is scaled out and
// only one process should poll the chains.

import { startWatcher } from "../src/lib/watcher/scheduler";

// The worker is the canonical watcher: enable by default unless explicitly off.
if (process.env.WATCHER_ENABLED === undefined) {
  process.env.WATCHER_ENABLED = "true";
}

console.log("[worker] IgnisPayments watcher worker starting...");
startWatcher({ keepAlive: true, runImmediately: true, force: true });

function shutdown(signal: string): void {
  console.log(`\n[worker] ${signal} received - shutting down.`);
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
