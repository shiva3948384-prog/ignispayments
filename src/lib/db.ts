import { PrismaClient } from "@prisma/client";
import {
  Semaphore,
  CircuitBreaker,
  OverloadedError,
  withTimeout,
} from "./resilience";
import { createEdgeClient } from "./db-edge";
import { restPing } from "./rest";

// Database access layer.
//
// The Prisma client is wrapped so that every model operation goes through a
// bounded gate: at most DB_MAX_INFLIGHT queries run at once, extra ones wait
// briefly, and once the wait queue fills the request is shed with a fast 503
// instead of piling up until the process dies. A short circuit breaker opens
// after a burst of failures so a struggling database can recover.
//
// Connection pool size is injected into the URL here (not hard-coded in .env)
// so it can be tuned per deployment without touching secrets.

function intEnv(key: string, fallback: number): number {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * Add sane pooling parameters to the Postgres URL unless the operator has
 * already set them. Keeps the connection count low so a small database (e.g.
 * a Supabase free instance) is not overwhelmed by the web tier.
 */
function buildDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw || !/^postgres(ql)?:\/\//i.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const set = (key: string, value: string) => {
      if (!url.searchParams.has(key)) url.searchParams.set(key, value);
    };
    set("connection_limit", String(intEnv("DB_POOL_MAX", 7)));
    set("pool_timeout", String(intEnv("DB_POOL_TIMEOUT_S", 15)));
    set("connect_timeout", String(intEnv("DB_CONNECT_TIMEOUT_S", 10)));
    if (process.env.DB_PGBOUNCER === "true") set("pgbouncer", "true");
    return url.toString();
  } catch {
    return raw;
  }
}

const DB_MAX_INFLIGHT = intEnv("DB_MAX_INFLIGHT", 24);
const DB_MAX_WAITERS = intEnv("DB_MAX_WAITERS", 128);
const DB_QUERY_TIMEOUT_MS = intEnv("DB_QUERY_TIMEOUT_MS", 8000);
const DB_BREAKER_THRESHOLD = intEnv("DB_BREAKER_THRESHOLD", 30);
const DB_BREAKER_COOLDOWN_MS = intEnv("DB_BREAKER_COOLDOWN_MS", 5000);

const gate = new Semaphore(DB_MAX_INFLIGHT, DB_MAX_WAITERS);
const breaker = new CircuitBreaker(DB_BREAKER_THRESHOLD, DB_BREAKER_COOLDOWN_MS);

function createClient() {
  const url = buildDatabaseUrl();
  const base = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    ...(url ? { datasources: { db: { url } } } : {}),
  });

  return base.$extends({
    query: {
      async $allOperations({ args, query, model, operation }) {
        if (breaker.open) {
          throw new OverloadedError(
            "Database is recovering. Please retry shortly.",
            breaker.retryAfterSec,
          );
        }

        const release = await gate.acquire(DB_QUERY_TIMEOUT_MS, 2);
        try {
          const result = await withTimeout(
            query(args) as Promise<unknown>,
            DB_QUERY_TIMEOUT_MS,
            `${model ?? "db"}.${operation}`,
          );
          breaker.success();
          return result as never;
        } catch (err) {
          breaker.failure();
          throw err;
        } finally {
          release();
        }
      },
    },
  });
}

type Db = ReturnType<typeof createClient>;

// Reuse a single Prisma client across hot reloads in dev to avoid
// exhausting database connections.
const globalForPrisma = globalThis as unknown as { prisma: Db | undefined };

// The client is built lazily, on first property access.
//
// This matters for the Cloudflare Worker deployment: Prisma ships a native
// query engine that cannot run on Workers, so merely *importing* this module
// must not construct a client. The Worker talks to Supabase over REST instead;
// if it ever bundles a route that imports `db`, the module still loads cleanly.
let cached: Db | undefined = globalForPrisma.prisma;

// True when this build is running on Cloudflare Workers (OpenNext). Evaluated
// lazily: in workerd `process.env` is populated per request, so reading it at
// module-evaluation time can be empty.
function isEdgeRuntime(): boolean {
  return process.env.IGNIS_EDGE === "1";
}

function client(): Db {
  if (!cached) {
    // The Worker cannot run Prisma's native engine, so it uses the PostgREST
    // shim; Node (the watcher and normal `next start`) keeps real Prisma.
    cached = isEdgeRuntime()
      ? (createEdgeClient() as unknown as Db)
      : createClient();
    if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = cached;
  }
  return cached;
}

export const prisma: Db = new Proxy({} as Db, {
  get(_target, prop) {
    const c = client();
    const value = (c as unknown as Record<string | symbol, unknown>)[prop];
    return typeof value === "function" ? value.bind(c) : value;
  },
}) as Db;

/** Lightweight runtime stats for the health endpoint. */
export function dbStats(): {
  inflight: number;
  waiting: number;
  breaker_open: boolean;
  max_inflight: number;
} {
  return {
    inflight: gate.inflight,
    waiting: gate.waiting,
    breaker_open: breaker.open,
    max_inflight: DB_MAX_INFLIGHT,
  };
}

/** Direct, un-gated database round-trip for readiness probes (time-boxed). */
export async function dbPing(timeoutMs = 3000): Promise<boolean> {
  if (isEdgeRuntime()) {
    return (await restPing(timeoutMs)).ok;
  }
  await withTimeout(prisma.$queryRaw`SELECT 1`, timeoutMs, "db.ping");
  return true;
}
