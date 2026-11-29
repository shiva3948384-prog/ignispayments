// Push the Worker's runtime secrets to Cloudflare from the local `.env`.
//
// One command instead of a dozen `wrangler secret put` prompts:
//
//   $env:CLOUDFLARE_API_TOKEN="..."; $env:CLOUDFLARE_ACCOUNT_ID="..."
//   npm run cf:secrets
//
// The Postgres connection string is intentionally NOT pushed — the Worker uses
// Supabase REST, and only the optional Node watcher needs DATABASE_URL.

import { readFileSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const KEEP = [
  "APP_URL",
  "APP_SECRET",
  "ADMIN_PASSWORD",
  "ADMIN_EMAIL",
  "WALLET_MNEMONIC",
  "NETWORK",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  // Brevo transactional email (merchant email verification).
  "BREVO_API_KEY",
  "BREVO_SENDER_EMAIL",
  "BREVO_SENDER_NAME",
  // External error tracking (Sentry-compatible). Optional; inert without a DSN.
  "ERROR_TRACKING_DSN",
  "ERROR_TRACKING_ENABLED",
  "ERROR_TRACKING_ENVIRONMENT",
  "ERROR_TRACKING_RELEASE",
];

// `.env` values may be wrapped in matching quotes (`APP_URL="https://..."`).
// Wrangler's dotenv parser strips them for `.dev.vars`, but `secret bulk` would
// store the quotes literally — so a quoted APP_URL would become invalid at
// runtime. Normalise the same way dotenv does.
function parseValue(raw) {
  const v = raw.trim();
  if (
    v.length >= 2 &&
    ((v[0] === '"' && v[v.length - 1] === '"') ||
      (v[0] === "'" && v[v.length - 1] === "'"))
  ) {
    return v.slice(1, -1);
  }
  return v;
}

if (!existsSync(".env")) {
  console.error("No .env file found.");
  process.exit(1);
}

if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) {
  console.error(
    "Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID first " +
      "(see DEPLOY-CLOUDFLARE.md).",
  );
  process.exit(1);
}

const secrets = {};
for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (!m) continue;
  if (!KEEP.includes(m[1])) continue;
  secrets[m[1]] = parseValue(m[2]);
}

const missing = KEEP.filter((k) => !(k in secrets));
if (missing.length) {
  console.warn(`Warning: missing in .env: ${missing.join(", ")}`);
}

const tmp = ".worker-secrets.json";
writeFileSync(tmp, JSON.stringify(secrets, null, 2), { mode: 0o600 });

let status = 1;
try {
  const res = spawnSync(`npx wrangler secret bulk ${tmp}`, {
    stdio: "inherit",
    shell: true,
  });
  status = res.status ?? 1;
} finally {
  try {
    unlinkSync(tmp);
  } catch {
    /* ignore */
  }
}

process.exit(status);