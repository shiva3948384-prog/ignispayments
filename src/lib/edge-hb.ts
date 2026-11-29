// In-memory cron heartbeat for the edge deployment.
//
// A Worker isolate keeps module-scope state for its lifetime, so this is a
// best-effort "did the scheduled handler run recently" signal for the smoke
// endpoint. It is NOT durable across isolates — the real watcher will persist
// its state to the database.

export const cronHeartbeat: { lastAt: number; runs: number; lastError: string | null } = {
  lastAt: 0,
  runs: 0,
  lastError: null,
};

export function recordCronRun(error?: string): void {
  cronHeartbeat.lastAt = Date.now();
  cronHeartbeat.runs += 1;
  cronHeartbeat.lastError = error ?? null;
}
