// Generate `.dev.vars` (Wrangler's local secrets file) from `.env`.
//
// Only the variables the Worker actually needs are copied, so the Postgres
// connection string (used by the optional Node watcher, not by the Worker)
// is deliberately left out. `.dev.vars` is git-ignored; `.env` stays the single
// source of truth for the operator.

import { readFileSync, writeFileSync, existsSync } from "node:fs";

const KEEP = new Set([
  "APP_URL",
  "APP_SECRET",
  "ADMIN_PASSWORD",
  "ADMIN_EMAIL",
  "WALLET_MNEMONIC",
  "NETWORK",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "WATCHER_ENABLED",
  "SWEEP_ENABLED",
  "ALLOW_PRIVATE_WEBHOOK_URLS",
]);

if (!existsSync(".env")) {
  console.error("No .env file found. Create one first (see .env.example).");
  process.exit(1);
}

const lines = readFileSync(".env", "utf8").split(/\r?\n/);
const out = ["NEXTJS_ENV=development"];
let copied = 0;

for (const line of lines) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (!m) continue;
  if (!KEEP.has(m[1])) continue;
  out.push(line);
  copied++;
}

writeFileSync(".dev.vars", out.join("\n") + "\n", "utf8");
console.log(`Wrote .dev.vars (${copied} env vars + NEXTJS_ENV).`);
