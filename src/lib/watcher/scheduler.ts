import { runWatcherTick } from "./tick";

export type StartWatcherOptions = {
  /** Override the tick interval (defaults to WATCHER_INTERVAL_MS or 30s). */
  intervalMs?: number;
  /** Force-enable even if WATCHER_ENABLED is not "true" (used by the worker). */
  force?: boolean;
  /** Keep the Node process alive (true for the standalone worker). */
  keepAlive?: boolean;
  /** Fire a tick right away instead of waiting a full interval. Default true. */
  runImmediately?: boolean;
};

// A single watcher per process. Held on globalThis so Next's dev hot-reload
// (which re-evaluates modules) cannot start a second overlapping timer.
const globalGuard = globalThis as unknown as { __ignispaymentsWatcher?: { started: boolean } };

let running = false;

export function startWatcher(options: StartWatcherOptions = {}): void {
  const enabled = options.force || process.env.WATCHER_ENABLED === "true";
  if (!enabled) {
    console.log("[watcher] disabled (set WATCHER_ENABLED=true to turn it on)");
    return;
  }

  globalGuard.__ignispaymentsWatcher ??= { started: false };
  if (globalGuard.__ignispaymentsWatcher.started) return;
  globalGuard.__ignispaymentsWatcher.started = true;

  const configured = Number(process.env.WATCHER_INTERVAL_MS ?? 30000);
  const intervalMs =
    options.intervalMs ??
    (Number.isFinite(configured) && configured >= 5000 ? configured : 30000);

  async function tick(): Promise<void> {
    if (running) {
      console.warn("[watcher] previous tick still running - skipping this one");
      return;
    }
    running = true;
    const startedAt = Date.now();
    try {
      const summary = await runWatcherTick();
      if (summary.scanned > 0) {
        console.log(`[watcher] tick ${Date.now() - startedAt}ms`, summary);
      }
    } catch (err) {
      console.error("[watcher] tick failed:", (err as Error).message);
    } finally {
      running = false;
    }
  }

  const timer = setInterval(tick, intervalMs);
  if (!options.keepAlive) timer.unref?.();

  console.log(
    `[watcher] started - every ${intervalMs}ms` +
      (options.keepAlive ? " (keep-alive)" : ""),
  );

  if (options.runImmediately !== false) void tick();
}
