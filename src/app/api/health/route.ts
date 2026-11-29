import { dbStats, dbPing } from "@/lib/db";
import { logEvent } from "@/lib/log";

// Liveness/readiness probe for load balancers and container orchestrators.
// Unauthenticated on purpose: it exposes no secrets, only whether the process
// is up and can reach the database, plus coarse load-shedding counters.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/health -> 200 when the DB answers in time, 503 otherwise.
export async function GET(): Promise<Response> {
  const started = Date.now();
  const time = new Date().toISOString();

  try {
    // Time-boxed: a hung database must not hang the probe (and therefore any
    // load balancer that relies on it).
    await dbPing(3000);
    const stats = dbStats();
    logEvent("info", "health.probe", {
      status: "ok",
      db: "up",
      latency_ms: Date.now() - started,
      db_inflight: stats.inflight,
      db_waiting: stats.waiting,
      db_breaker_open: stats.breaker_open,
    });
    return Response.json(
      {
        status: "ok",
        db: "up",
        latency_ms: Date.now() - started,
        uptime_s: Math.round(process.uptime()),
        // Expose pressure so an operator (or an autoscaler) can see load before
        // it becomes an outage.
        db_inflight: stats.inflight,
        db_waiting: stats.waiting,
        db_max_inflight: stats.max_inflight,
        db_breaker_open: stats.breaker_open,
        time,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    logEvent("error", "health.probe", {
      status: "error",
      db: "down",
      latency_ms: Date.now() - started,
      error: (err as Error).message,
    });
    return Response.json(
      {
        status: "error",
        db: "down",
        ...dbStats(),
        // Never leak connection details to unauthenticated probes in production.
        ...(process.env.NODE_ENV === "production"
          ? {}
          : { error: (err as Error).message }),
        time,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
