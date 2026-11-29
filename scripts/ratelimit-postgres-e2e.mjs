// Real-PostgreSQL rate-limiting end-to-end test.
//
//   node scripts/ratelimit-postgres-e2e.mjs   (npm run ratelimit-pg-test)
//
// The existing `ratelimit-http-e2e.mjs` proves the HTTP limiter against an
// in-memory PostgREST *double*, and `postgres-integration.mjs` proves the
// `rate_limit_hit` SQL function against a real cluster. Neither covers the
// seam between them. This harness closes that gap: the app instances talk real
// HTTP to a thin PostgREST-protocol shim that executes the *real* SQL function
// on a real, throw-away PostgreSQL cluster.
//
// What it proves:
//   1. the app's `RATE_LIMIT_STORE=db` path reaches a real PostgreSQL function;
//   2. the shared limit is enforced across two app instances;
//   3. concurrent requests are counted exactly by the atomic SQL;
//   4. a different client keeps an isolated counter;
//   5. a failing store falls back to the in-process limiter (fail-safe);
//   6. the shared limit recovers when the store returns;
//   7. window expiry works through the real store.
//
// It NEVER connects to Supabase / the production database, uses synthetic data
// only, binds loopback ports, and tears everything down at the end.

import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

import { syntheticE2eEnv, assertIsolatedDatabase } from "./lib/isolation.mjs";

const require = createRequire(import.meta.url);
const { Client, Pool } = require("pg");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const e2eDir = path.join(root, ".e2e");
const seedDb = path.join(e2eDir, "e2e.db");
const testDb = path.join(e2eDir, "rl-pg.db");
const testDbUrl = `file:${testDb.replace(/\\/g, "/")}`;
const dataDir = path.join(e2eDir, "pgdata-rl");

const PG_PORT = 55433;
const PG_USER = "ignis_rl";
const PG_PASSWORD = "ignis_rl_pw";
const PG_DB = "ignis_rl";

const STORE_PORT = 54398; // PostgREST-protocol shim
const PORT_A = 3111;
const PORT_B = 3112;
const VERIFY_LIMIT = 20; // /api/auth/verify: 20 per IP per 60 s (pure limiter)
const VERIFY_WINDOW_SEC = 60;

let passed = 0;
let failed = 0;
function check(label, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(label, got, want) {
  check(label, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

function conn(db) {
  return `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${PG_PORT}/${db}`;
}

// Windows keeps file handles on the cluster directory for a short time after
// PostgreSQL stops, so a plain rmSync can throw EPERM/EBUSY. Best-effort: retry,
// then warn instead of failing an otherwise green run.
function removeDataDir() {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    return true;
  } catch (err) {
    console.warn(
      `[rl-pg] warning: could not remove ${dataDir} (${err && err.code ? err.code : err}); it will be recreated on the next run`,
    );
    return false;
  }
}

// ------------------------------------------------- PostgREST-protocol shim
/**
 * A minimal, faithful stand-in for Supabase PostgREST's RPC endpoint. It speaks
 * the exact request path the app builds (`${SUPABASE_URL}/rest/v1/rpc/<fn>`)
 * and executes the real SQL function via `pg`, returning the rows array the
 * client parses. Control endpoints drive the store's failure/expiry states.
 */
function startStore() {
  let failMode = false;
  const pool = new Pool({ connectionString: conn(PG_DB), max: 10 });

  const server = http.createServer((req, res) => {
    const send = (code, body) => {
      const text = JSON.stringify(body);
      res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
      res.end(text);
    };
    const onBody = (cb) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => cb(raw));
    };

    if (req.url === "/__control/reset") {
      pool
        .query('truncate table "RateLimit"')
        .then(() => {
          failMode = false;
          send(200, { ok: true, size: 0 });
        })
        .catch((err) => send(500, { message: err.message }));
      return;
    }
    if (req.url === "/__control/state") {
      pool
        .query('select key from "RateLimit" order by key')
        .then((r) => send(200, { size: r.rowCount, keys: r.rows.map((x) => x.key) }))
        .catch((err) => send(500, { message: err.message }));
      return;
    }
    if (req.url === "/__control/fail") {
      failMode = true;
      return send(200, { ok: true, failMode });
    }
    if (req.url === "/__control/recover") {
      failMode = false;
      return send(200, { ok: true, failMode });
    }
    if (req.url === "/__control/expire") {
      pool
        .query(`update "RateLimit" set "resetAt" = now() - interval '1 second'`)
        .then((r) => send(200, { ok: true, expired: r.rowCount }))
        .catch((err) => send(500, { message: err.message }));
      return;
    }
    if (req.url === "/rest/v1/rpc/rate_limit_hit" && req.method === "POST") {
      if (failMode) return send(500, { message: "store unavailable (injected)" });
      onBody((raw) => {
        let args = {};
        try {
          args = JSON.parse(raw || "{}");
        } catch {
          return send(400, { message: "bad json" });
        }
        const key = String(args.p_key ?? "");
        const windowMs = Number(args.p_window_ms) || 60_000;
        const nowIso = String(args.p_now ?? new Date().toISOString());
        if (!key) return send(400, { message: "p_key required" });
        pool
          .query("select * from rate_limit_hit($1,$2,$3)", [key, windowMs, nowIso])
          .then((r) => send(200, r.rows))
          .catch((err) => send(500, { message: err.message, code: err.code }));
      });
      return;
    }
    // Any other REST call (health/blog storage) is a harmless empty list.
    return send(200, []);
  });

  return new Promise((resolve) => {
    server.listen(STORE_PORT, "127.0.0.1", () =>
      resolve({ server, pool, close: () => new Promise((r) => server.close(r)) }),
    );
  });
}

// ---------------------------------------------------------------- HTTP helpers
async function call(port, pathname, { body, ip, method = "POST" } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: {
      "content-type": "application/json",
      "user-agent": "ignis-ratelimit-pg-e2e/1.0",
      accept: "application/json",
      ...(ip ? { "cf-connecting-ip": ip } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, retryAfter: res.headers.get("retry-after"), json };
}

const verifyBody = { token: "invalid-token-for-rate-limit-test" };
const verify = (port, ip) => call(port, "/api/auth/verify", { ip, body: verifyBody });

async function verifyBurst(port, ip, n) {
  let allowed = 0;
  let blocked = 0;
  for (let i = 0; i < n; i++) {
    const r = await verify(port, ip);
    if (r.status === 429) blocked++;
    else allowed++;
  }
  return { allowed, blocked };
}

async function waitForHealth(port, timeoutMs = 120_000) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      last = `${res.status}`;
      if (res.status === 200) return;
    } catch (err) {
      last = err.message;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server on ${port} did not become healthy (${last})`);
}

function serverEnv(port) {
  const env = syntheticE2eEnv(process.env, {
    DATABASE_URL: testDbUrl,
    APP_URL: `http://127.0.0.1:${port}`,
    APP_SECRET: `ratelimit-pg-synthetic-secret-${port}-0123456789abcdef`,
    WALLET_MNEMONIC:
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
    NETWORK: "testnet",
    ADMIN_EMAIL: "admin.rlpg@ignis.test",
    ADMIN_PASSWORD: "RlPgAdmin!Passw0rd-2026",
    SUPABASE_URL: `http://127.0.0.1:${STORE_PORT}`,
    SUPABASE_ANON_KEY: "rl-pg-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "rl-pg-service-role-key",
    RATE_LIMIT_STORE: "db",
  });
  // Task 4: every harness that starts an app must prove its effective env is
  // local before anything is spawned.
  assertIsolatedDatabase(env, { context: `ratelimit-pg :${port}` });
  return env;
}

function startServer(port) {
  const nextBin = require.resolve("next/dist/bin/next");
  return spawn(process.execPath, [nextBin, "start", "-p", String(port)], {
    cwd: root,
    env: serverEnv(port),
    stdio: "ignore",
  });
}

function kill(server) {
  if (server?.pid) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
}

async function control(action) {
  const res = await fetch(`http://127.0.0.1:${STORE_PORT}/__control/${action}`, { method: "POST" });
  return res.json();
}

// ---------------------------------------------------------------- the suite
async function main() {
  mkdirSync(e2eDir, { recursive: true });
  removeDataDir();
  mkdirSync(dataDir, { recursive: true });

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: PG_USER,
    password: PG_PASSWORD,
    port: PG_PORT,
    persistent: false,
    autoRehydrateSymlinks: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
    onError: () => {},
  });

  let admin;
  let store;
  let a;
  let b;
  try {
    console.log("[rl-pg] initialising throw-away PostgreSQL cluster...");
    await pg.initialise();
    await pg.start();
    await pg.createDatabase(PG_DB);

    admin = new Client({ connectionString: conn(PG_DB) });
    await admin.connect();
    check("connected to isolated PostgreSQL", true);
    const version = await admin.query("select version()");
    check(
      "the store backend is a real PostgreSQL server",
      /postgresql/i.test(version.rows[0].version),
      version.rows[0].version?.slice(0, 40),
    );

    const baseline = readFileSync(
      path.join(root, "prisma", "migrations_postgres", "0001_baseline", "migration.sql"),
      "utf8",
    ).replace(/^\uFEFF/, "");
    await admin.query(baseline);
    check("baseline migration applied (RateLimit table exists)", true);

    const rateSql = readFileSync(
      path.join(root, "prisma", "manual-2026-11-28e-rate-limit.sql"),
      "utf8",
    ).replace(/^\uFEFF/, "");
    await admin.query(rateSql);
    const fn = await admin.query("select proname from pg_proc where proname='rate_limit_hit'");
    eq("rate_limit_hit function installed", fn.rowCount, 1);

    // Direct probe: the atomic function increments and resets correctly.
    const t0 = "2026-11-29T10:00:00.000Z";
    const h1 = await admin.query("select * from rate_limit_hit($1,$2,$3)", ["probe", 60000, t0]);
    const h2 = await admin.query("select * from rate_limit_hit($1,$2,$3)", ["probe", 60000, t0]);
    eq("direct SQL: first hit counts 1", Number(h1.rows[0].count), 1);
    eq("direct SQL: second hit counts 2", Number(h2.rows[0].count), 2);

    console.log(`[rl-pg] starting PostgREST shim on :${STORE_PORT}`);
    store = await startStore();

    if (!existsSync(seedDb)) {
      console.log("[rl-pg] seeding synthetic app database...");
      const seed = spawnSync(process.execPath, ["--import", "tsx", "scripts/e2e-seed.ts"], {
        cwd: root,
        env: syntheticE2eEnv(process.env),
        stdio: "inherit",
      });
      if (seed.status !== 0) throw new Error("e2e seed failed");
    }
    copyFileSync(seedDb, testDb);

    a = startServer(PORT_A);
    b = startServer(PORT_B);
    await Promise.all([waitForHealth(PORT_A), waitForHealth(PORT_B)]);
    console.log(`[rl-pg] instances healthy on ${PORT_A}/${PORT_B}\n`);

    // 1. Normal request is not throttled (counter starts at 1).
    console.log("normal traffic");
    const normal = await verify(PORT_A, "203.0.113.10");
    eq("a verify request is not throttled (400 invalid token, not 429)", normal.status, 400);

    // 2. Limit enforcement over real HTTP -> real PostgreSQL.
    console.log("limit enforcement (verify: 20 per 60 s)");
    const enforce = await verifyBurst(PORT_A, "203.0.113.11", VERIFY_LIMIT);
    eq(`first ${VERIFY_LIMIT} verify requests are allowed`, enforce.allowed, VERIFY_LIMIT);
    const firstBlocked = await verify(PORT_A, "203.0.113.11");
    eq("request over the limit returns 429", firstBlocked.status, 429);
    check(
      "429 carries a Retry-After header",
      /^\d+$/.test(String(firstBlocked.retryAfter ?? "")),
      `got ${JSON.stringify(firstBlocked.retryAfter)}`,
    );
    const retry = Number(firstBlocked.retryAfter);
    check(
      `Retry-After is within the ${VERIFY_WINDOW_SEC}s window`,
      retry >= 1 && retry <= VERIFY_WINDOW_SEC,
      `got ${retry}`,
    );

    // 3. The counter really landed in PostgreSQL (proves HTTP reached the SQL).
    const state = await control("state");
    check(
      "PostgreSQL stored the verify counter for the client",
      state.keys.includes("verify:203.0.113.11"),
      JSON.stringify(state.keys),
    );

    // 4. A different client has an isolated counter.
    console.log("client isolation");
    const otherClient = await verify(PORT_A, "203.0.113.12");
    check("a different IP is not affected by another IP's block", otherClient.status !== 429, `got ${otherClient.status}`);

    // 5. Two instances share one real store (global limit).
    console.log("multi-instance shared store");
    await control("reset");
    const splitIp = "203.0.113.13";
    const halfA = await verifyBurst(PORT_A, splitIp, 10);
    const halfB = await verifyBurst(PORT_B, splitIp, 10);
    eq("10 + 10 requests across both instances are allowed", halfA.allowed + halfB.allowed, VERIFY_LIMIT);
    const crossInstance = await verify(PORT_B, splitIp);
    eq("the 21st request is blocked across both instances", crossInstance.status, 429);

    // 6. Concurrency is counted exactly by the atomic SQL.
    console.log("concurrency");
    await control("reset");
    const burstIp = "203.0.113.14";
    const burst = await Promise.all(Array.from({ length: 45 }, () => verify(PORT_A, burstIp)));
    const allowedCount = burst.filter((r) => r.status !== 429).length;
    const blockedCount = burst.filter((r) => r.status === 429).length;
    eq(`exactly ${VERIFY_LIMIT} of 45 concurrent requests are allowed`, allowedCount, VERIFY_LIMIT);
    eq(`exactly ${45 - VERIFY_LIMIT} of 45 concurrent requests are blocked`, blockedCount, 45 - VERIFY_LIMIT);

    // 7. A failing store fails safe (local limiter still limits).
    console.log("store failure -> fail-safe");
    await control("reset");
    await control("fail");
    const fail = await verifyBurst(PORT_A, "203.0.113.15", VERIFY_LIMIT + 2);
    eq(`fallback enforces the per-process limit (${VERIFY_LIMIT} allowed of ${VERIFY_LIMIT + 2})`, fail.allowed, VERIFY_LIMIT);
    eq("fallback denies the overflow with 429", fail.blocked, 2);
    const peerAfterFail = await verify(PORT_B, "203.0.113.15");
    check(
      "fallback is not cluster-wide (documented limitation, never opens the limit)",
      peerAfterFail.status !== 429,
      `got ${peerAfterFail.status}`,
    );

    // 8. Recovery after the real store returns.
    console.log("store recovery");
    await control("recover");
    await control("reset");
    const recoverIp = "203.0.113.16";
    await verifyBurst(PORT_A, recoverIp, VERIFY_LIMIT);
    const recovered = await verify(PORT_B, recoverIp);
    eq("shared limit is enforced again after recovery", recovered.status, 429);

    // 9. Window expiry through the real store (expire the row instead of waiting).
    console.log("window expiry (real store)");
    await control("reset");
    const expiryIp = "203.0.113.17";
    await verifyBurst(PORT_A, expiryIp, VERIFY_LIMIT);
    const blockedBefore = await verify(PORT_A, expiryIp);
    eq("client is blocked before the window expires", blockedBefore.status, 429);
    const expired = await control("expire");
    check("the fixed-window row was expired in PostgreSQL", expired.expired >= 1, JSON.stringify(expired));
    const afterExpiry = await verify(PORT_A, expiryIp);
    check("the fixed window expires and the client is allowed again", afterExpiry.status !== 429, `got ${afterExpiry.status}`);
  } finally {
    kill(a);
    kill(b);
    if (store) await store.close().catch(() => {});
    if (store?.pool) await store.pool.end().catch(() => {});
    if (admin) await admin.end().catch(() => {});
    await pg.stop().catch(() => {});
    removeDataDir();
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      try {
        rmSync(`${testDb}${suffix}`, { force: true });
      } catch {
        /* ignore locked leftovers */
      }
    }
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("[rl-pg] error:", err && err.stack ? err.stack : err);
  process.exit(1);
});
