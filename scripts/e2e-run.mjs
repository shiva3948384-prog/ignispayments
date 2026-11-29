// Orchestrates the isolated browser/E2E environment.
//
//   node scripts/e2e-run.mjs                # browser + a11y + responsive
//   node scripts/e2e-run.mjs --lighthouse   # also run Lighthouse lab audits
//
// Steps:
//   1. (re)build the synthetic SQLite database under `.e2e/`;
//   2. start an offline mock of the blog storage bucket;
//   3. start the real production build with `next start` on 127.0.0.1:3100,
//      using ONLY synthetic env values (no real secrets, no real database);
//   4. run the Playwright/axe suite (and optionally Lighthouse);
//   5. tear everything down.
//
// It never deploys and never touches production.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { startMockStorage } from "./e2e-mock-storage.mjs";
import { syntheticE2eEnv, assertIsolatedDatabase } from "./lib/isolation.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const e2eDir = path.join(root, ".e2e");
const dbPath = path.join(e2eDir, "e2e.db");
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
const BASE = "http://127.0.0.1:3100";
const STORAGE_PORT = 54321;

const withLighthouse = process.argv.includes("--lighthouse");
const lighthouseMulti = process.argv.includes("--lighthouse-multi");

function runNode(args, extraEnv = {}) {
  const res = spawnSync(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    stdio: "inherit",
  });
  if (res.status !== 0) throw new Error(`command failed: node ${args.join(" ")}`);
}

function baseEnv() {
  const env = syntheticE2eEnv(process.env, {
    DATABASE_URL: dbUrl,
    APP_URL: BASE,
    APP_SECRET: "e2e-only-synthetic-app-secret-0123456789abcdef0123456789",
    WALLET_MNEMONIC:
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
    NETWORK: "testnet",
    ADMIN_EMAIL: "admin.e2e@ignis.test",
    ADMIN_PASSWORD: "E2eAdmin!Passw0rd-2026",
    // Offline stand-in for Supabase Storage (blog content only).
    SUPABASE_URL: `http://127.0.0.1:${STORAGE_PORT}`,
    SUPABASE_ANON_KEY: "e2e-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "e2e-service-role-key",
  });
  // Refuse to start the suite if the effective environment is not local.
  assertIsolatedDatabase(env, { context: "e2e-run" });
  return env;
}

async function waitForHealth(timeoutMs = 120000) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      const body = await res.text();
      last = `${res.status} ${body.slice(0, 200)}`;
      if (res.status === 200) return;
    } catch (err) {
      last = err.message;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`server did not become healthy: ${last}`);
}

async function main() {
  console.log("[e2e] rebuilding synthetic database…");
  runNode(["--import", "tsx", "scripts/e2e-seed.ts"], syntheticE2eEnv(process.env));

  console.log(`[e2e] starting mock storage on :${STORAGE_PORT}`);
  const storage = await startMockStorage({
    port: STORAGE_PORT,
    postsFile: path.join(e2eDir, "posts.json"),
  });

  const logFile = path.join(e2eDir, "next.log");
  const logFd = openSync(logFile, "w");
  const nextBin = require.resolve("next/dist/bin/next");
  const server = spawn(process.execPath, [nextBin, "start", "-p", "3100"], {
    cwd: root,
    env: baseEnv(),
    stdio: ["ignore", logFd, logFd],
  });

  let exited = null;
  server.on("exit", (code, signal) => {
    exited = { code, signal };
  });

  const teardown = () => {
    try {
      storage.close();
    } catch {
      /* ignore */
    }
    if (server.pid) {
      spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    }
  };

  try {
    console.log("[e2e] waiting for production server…");
    await waitForHealth();
    console.log("[e2e] server healthy at", BASE);

    const { run } = await import("./e2e-browser.mjs");
    const summary = await run({ baseUrl: BASE });

    let lighthouse = null;
    if (withLighthouse) {
      console.log("\n[e2e] running Lighthouse lab audits…");
      const { runLighthouse } = await import("./lighthouse-run.mjs");
      lighthouse = await runLighthouse({
        baseUrl: BASE,
        outDir: path.join(e2eDir, "lighthouse"),
        ...(lighthouseMulti ? { runs: 3, formFactors: ["mobile", "desktop"] } : {}),
      });
    }

    const report = { ranAt: new Date().toISOString(), baseUrl: BASE, browser: summary, lighthouse };
    writeFileSync(path.join(e2eDir, "e2e-summary.json"), JSON.stringify(report, null, 2));

    if (summary.failed > 0) {
      console.error(`\n[e2e] ${summary.failed} browser assertion(s) failed.`);
      process.exitCode = 1;
    }
    if (lighthouse && lighthouse.failed > 0) {
      console.error(`\n[e2e] ${lighthouse.failed} Lighthouse run(s) failed.`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error("[e2e] error:", err.message);
    if (existsSync(logFile)) {
      const tail = readFileSync(logFile, "utf8").split("\n").slice(-40).join("\n");
      console.error("[e2e] server log tail:\n" + tail);
    }
    if (exited) console.error("[e2e] server exited:", exited);
    process.exitCode = 1;
  } finally {
    teardown();
  }
}

main();