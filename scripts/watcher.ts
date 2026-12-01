// Standalone watcher worker.
//
//   npm run worker        ->  node --env-file=.env --import tsx scripts/watcher.ts
//
// Runs the exact same tick loop as the in-process watcher, but as its own long
// lived process — ideal for production where the web tier is scaled out and
// only one process should poll the chains.

import { startWatcher } from "../src/lib/watcher/scheduler";
import { inspectSafety } from "../src/lib/audit/safetyGuard";

// APPLICATION SAFETY INTEGRATION: the worker is a live financial entry point.
// When the operator marks this process as an audit/simulation run, refuse to
// start if a live flag or live credential is visible. Production (audit flag
// unset) is unaffected — its gate remains the external review process.
if (process.env.AUDIT_SIMULATION === "1") {
  const report = inspectSafety(process.env);
  if (!report.safe) {
    console.error(
      `[worker] refusing to start: unsafe audit environment: ${report.reasons.join("; ")}`,
    );
    process.exit(1);
  }
}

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
