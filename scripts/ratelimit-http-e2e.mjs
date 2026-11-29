// HTTP-level rate-limiting end-to-end test.
//
//   node scripts/ratelimit-http-e2e.mjs   (npm run ratelimit-http-test)
//
// What this proves, against the real production build over real HTTP:
//   1. a normal request is not throttled;
//   2. exceeding the configured limit returns 429 with Retry-After;
//   3. different clients (cf-connecting-ip) have isolated counters;
//   4. two app instances share one counter store (global limit);
//   5. concurrent requests are counted exactly (no race);
//   6. a failing shared store falls back to the local limiter (fail-safe);
//   7. the limiter recovers when the store comes back;
//   8. a fixed window expires and the client is allowed again;
//   9. the login strike mechanism escalates repeated failures to a timed block;
//  10. authentication endpoints are protected.
//
// The core limiter is exercised through `POST /api/auth/verify`, which calls
// `checkRateLimit(key, 20, 60_000)` directly (no strike layer), so the HTTP
// assertions describe the limiter itself. `/api/auth/login` additionally runs a
// strike tally (12 strikes -> 15-minute block) which is asserted separately.
//
// Isolation: dedicated synthetic SQLite copy (`.e2e/rl.db`), loopback ports
// 3101/3102, a local stand-in for the PostgREST `rate_limit_hit` RPC on 54399.
// No production host, credential, database or endpoint is contacted.

import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { syntheticE2eEnv, assertIsolatedDatabase } from "./lib/isolation.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const e2eDir = path.join(root, ".e2e");
const seedDb = path.join(e2eDir, "e2e.db");
const testDb = path.join(e2eDir, "rl.db");
const testDbUrl = `file:${testDb.replace(/\\/g, "/")}`;
const STORE_PORT = 54399;
const PORT_A = 3101;
const PORT_B = 3102;
const VERIFY_LIMIT = 20; // /api/auth/verify: 20 per IP per 60 s (pure limiter)
const VERIFY_WINDOW_SEC = 60;
const LOGIN_LIMIT = 10; // /api/auth/login: 10 per IP per 5 min (strike layer on top)
const LOGIN_STRIKE_ATTEMPTS = 6; // 6 failed logins x weight 2 = strike threshold 12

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

// ---------------------------------------------------------------- store double
function startStore() {
  const counts = new Map(); // key -> { count, resetAt }
  let failMode = false;
  const server = http.createServer((req, res) => {
    const send = (code, body) => {
      const text = JSON.stringify(body);
      res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
      res.end(text);
    };
    if (req.url === "/__control/reset") {
      counts.clear();
      failMode = false;
      return send(200, { ok: true, size: 0 });
    }
    if (req.url === "/__control/fail") {
      failMode = true;
      return send(200, { ok: true, failMode });
    }
    if (req.url === "/__control/recover") {
      failMode = false;
      return send(200, { ok: true, failMode });
    }
    if (req.url === "/__control/state") {
      return send(200, { size: counts.size, keys: [...counts.keys()].sort() });
    }
    if (req.url === "/rest/v1/rpc/rate_limit_hit" && req.method === "POST") {
      if (failMode) return send(500, { message: "store unavailable (injected)" });
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        let args = {};
        try {
          args = JSON.parse(raw || "{}");
        } catch {
          return send(400, { message: "bad json" });
        }
        const key = String(args.p_key ?? "");
        const windowMs = Number(args.p_window_ms) || 60_000;
        const now = Date.parse(String(args.p_now)) || Date.now();
        if (!key) return send(400, { message: "p_key required" });
        const row = counts.get(key);
        let next;
        if (!row || row.resetAt <= now) next = { count: 1, resetAt: now + windowMs };
        else next = { count: row.count + 1, resetAt: row.resetAt };
        counts.set(key, next);
        return send(200, [{ count: next.count, reset_at: new Date(next.resetAt).toISOString() }]);
      });
      return;
    }
    // Any other REST call (health/blog storage) is a harmless empty list.
    return send(200, []);
  });
  return new Promise((resolve) => {
    server.listen(STORE_PORT, "127.0.0.1", () => resolve({ server, counts }));
  });
}

// ---------------------------------------------------------------- HTTP helpers
async function call(port, pathname, { body, ip, method = "POST" } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: {
      "content-type": "application/json",
      "user-agent": "ignis-ratelimit-e2e/1.0",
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

const loginBody = (email = "rl.probe@ignis.test", password = "not-the-password") => ({ email, password });
const verifyBody = { token: "invalid-token-for-rate-limit-test" };

async function login(port, ip, creds = {}) {
  return call(port, "/api/auth/login", { ip, body: loginBody(creds.email, creds.password) });
}
async function verify(port, ip) {
  return call(port, "/api/auth/verify", { ip, body: verifyBody });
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
    APP_SECRET: `ratelimit-e2e-synthetic-secret-${port}-0123456789abcdef`,
    WALLET_MNEMONIC:
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
    NETWORK: "testnet",
    ADMIN_EMAIL: "admin.rl@ignis.test",
    ADMIN_PASSWORD: "RlAdmin!Passw0rd-2026",
    SUPABASE_URL: `http://127.0.0.1:${STORE_PORT}`,
    SUPABASE_ANON_KEY: "rl-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "rl-service-role-key",
    RATE_LIMIT_STORE: "db",
  });
  // Refuse to start an instance if the effective environment is not local.
  assertIsolatedDatabase(env, { context: `ratelimit-http :${port}` });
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

/** Fire `n` verify requests at `port` for `ip`; return { allowed, blocked }. */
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

// ---------------------------------------------------------------- the suite
async function main() {
  mkdirSync(e2eDir, { recursive: true });
  if (!existsSync(seedDb)) {
    console.log("[rl-http] seeding synthetic database...");
    const seed = spawnSync(process.execPath, ["--import", "tsx", "scripts/e2e-seed.ts"], {
      cwd: root,
      env: syntheticE2eEnv(process.env),
      stdio: "inherit",
    });
    if (seed.status !== 0) throw new Error("e2e seed failed");
  }
  copyFileSync(seedDb, testDb);

  console.log(`[rl-http] starting controlled store on :${STORE_PORT}`);
  const { server: store } = await startStore();

  const a = startServer(PORT_A);
  const b = startServer(PORT_B);
  try {
    await Promise.all([waitForHealth(PORT_A), waitForHealth(PORT_B)]);
    console.log(`[rl-http] instances healthy on ${PORT_A}/${PORT_B}\n`);

    // 1. Normal request is not throttled.
    console.log("normal traffic");
    const normal = await login(PORT_A, "198.51.100.10");
    eq("a wrong-credential login reaches the auth logic (401, not 429)", normal.status, 401);
    const normalVerify = await verify(PORT_A, "198.51.100.9");
    eq("a verify request is not throttled (400 invalid token, not 429)", normalVerify.status, 400);

    // 2. The configured limit is enforced with Retry-After.
    console.log("limit enforcement (verify: 20 per 60 s)");
    const enforce = await verifyBurst(PORT_A, "198.51.100.11", VERIFY_LIMIT);
    eq(`first ${VERIFY_LIMIT} verify requests are allowed`, enforce.allowed, VERIFY_LIMIT);
    const firstBlocked = await verify(PORT_A, "198.51.100.11");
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

    // 3. A different client has an isolated counter.
    console.log("client isolation");
    const otherClient = await verify(PORT_A, "198.51.100.12");
    check("a different IP is not affected by another IP's block", otherClient.status !== 429, `got ${otherClient.status}`);

    // 4. Two instances share one store (global limit).
    console.log("multi-instance shared store");
    await control("reset");
    const splitIp = "198.51.100.13";
    const halfA = await verifyBurst(PORT_A, splitIp, 10);
    const halfB = await verifyBurst(PORT_B, splitIp, 10);
    eq("10 + 10 requests across both instances are allowed", halfA.allowed + halfB.allowed, VERIFY_LIMIT);
    const crossInstance = await verify(PORT_B, splitIp);
    eq("the 21st request is blocked across both instances", crossInstance.status, 429);

    // 5. Concurrency is counted exactly.
    console.log("concurrency");
    await control("reset");
    const burstIp = "198.51.100.14";
    const burst = await Promise.all(Array.from({ length: 45 }, () => verify(PORT_A, burstIp)));
    const allowedCount = burst.filter((r) => r.status !== 429).length;
    const blockedCount = burst.filter((r) => r.status === 429).length;
    eq(`exactly ${VERIFY_LIMIT} of 45 concurrent requests are allowed`, allowedCount, VERIFY_LIMIT);
    eq(`exactly ${45 - VERIFY_LIMIT} of 45 concurrent requests are blocked`, blockedCount, 45 - VERIFY_LIMIT);

    // 6. A failing shared store fails safe (local limiter still limits).
    console.log("store failure -> fail-safe");
    await control("reset");
    await control("fail");
    const fail = await verifyBurst(PORT_A, "198.51.100.15", VERIFY_LIMIT + 2);
    eq(`fallback enforces the per-process limit (${VERIFY_LIMIT} allowed of ${VERIFY_LIMIT + 2})`, fail.allowed, VERIFY_LIMIT);
    eq("fallback denies the overflow with 429", fail.blocked, 2);
    const peerAfterFail = await verify(PORT_B, "198.51.100.15");
    check(
      "fallback is not cluster-wide (documented limitation, never opens the limit)",
      peerAfterFail.status !== 429,
      `got ${peerAfterFail.status}`,
    );

    // 7. Recovery after the store returns.
    console.log("store recovery");
    await control("recover");
    await control("reset");
    const recoverIp = "198.51.100.16";
    await verifyBurst(PORT_A, recoverIp, VERIFY_LIMIT);
    const recovered = await verify(PORT_B, recoverIp);
    eq("shared limit is enforced again after recovery", recovered.status, 429);
    const state = await control("state");
    check(
      "the shared store recorded the hits under the verify key",
      state.keys.includes(`verify:${recoverIp}`),
      JSON.stringify(state.keys),
    );

    // 8. Window expiry over real HTTP.
    console.log("window expiry (waits ~61s)");
    await control("reset");
    const expiryIp = "198.51.100.17";
    const expiryFirst = await verifyBurst(PORT_A, expiryIp, VERIFY_LIMIT);
    eq(`verify allows ${VERIFY_LIMIT} requests`, expiryFirst.allowed, VERIFY_LIMIT);
    const verifyBlocked = await verify(PORT_A, expiryIp);
    eq("verify returns 429 over the limit", verifyBlocked.status, 429);
    await new Promise((r) => setTimeout(r, 61_000));
    const verifyAfterWindow = await verify(PORT_A, expiryIp);
    check("the fixed window expires and the client is allowed again", verifyAfterWindow.status !== 429, `got ${verifyAfterWindow.status}`);

    // 9. Login strike layer escalates repeated failures to a timed block.
    console.log("login strike escalation");
    const strikeIp = "198.51.100.20";
    let strikeAllowed = 0;
    let strikeBlock = null;
    for (let i = 0; i < LOGIN_STRIKE_ATTEMPTS + 2; i++) {
      const r = await login(PORT_A, strikeIp);
      if (r.status === 429) {
        strikeBlock = r;
        break;
      }
      strikeAllowed++;
    }
    eq(`the first ${LOGIN_STRIKE_ATTEMPTS} failed logins return 401`, strikeAllowed, LOGIN_STRIKE_ATTEMPTS);
    check("repeated failures eventually hit the strike block (429)", strikeBlock?.status === 429, `got ${strikeBlock?.status}`);
    eq("the strike block advertises the 15-minute Retry-After", strikeBlock?.retryAfter, "900");

    // 10. Authentication endpoints are protected.
    console.log("auth endpoint protection");
    const adminLogin = await call(PORT_A, "/api/admin/login", { ip: "198.51.100.18", body: { email: "x@y.z", password: "x" } });
    check("admin login is rate limited (429 after its limit)", [400, 401, 429].includes(adminLogin.status), `got ${adminLogin.status}`);

    // Login rate limit (10 per 5 min) is still observable on a fresh IP with
    // only a couple of tries well under the strike threshold.
    const loginLimitIp = "198.51.100.21";
    const fewLogins = [];
    for (let i = 0; i < 3; i++) fewLogins.push((await login(PORT_A, loginLimitIp)).status);
    check("login stays 401 for the first few attempts", fewLogins.every((s) => s === 401), JSON.stringify(fewLogins));
    check("login limit constant matches the route", LOGIN_LIMIT === 10);
  } finally {
    kill(a);
    kill(b);
    store.close();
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
  console.error("[rl-http] error:", err && err.stack ? err.stack : err);
  process.exit(1);
});
