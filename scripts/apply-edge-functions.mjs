// Apply prisma/edge-functions.sql to the Supabase project via the Management API.
//
//   $env:SUPABASE_ACCESS_TOKEN = "sbp_..."      # Personal access token
//   npm run db:edge-functions
//
// The project ref is derived from SUPABASE_URL. Nothing is printed except the
// outcome; the token and connection details stay out of the logs.
//
// Prefer the Supabase SQL editor? Run `node scripts/apply-edge-functions.mjs --print`
// and paste the result there instead.

import { readFileSync, existsSync } from "node:fs";

const sqlPath = "prisma/edge-functions.sql";
if (!existsSync(sqlPath)) {
  console.error(`Missing ${sqlPath}`);
  process.exit(1);
}
const sql = readFileSync(sqlPath, "utf8");

if (process.argv.includes("--print")) {
  process.stdout.write(sql);
  process.exit(0);
}

const token = (process.env.SUPABASE_ACCESS_TOKEN ?? "").trim();
if (!token) {
  console.error(
    "Set SUPABASE_ACCESS_TOKEN (a Supabase personal access token) first,\n" +
      "or run with --print and paste prisma/edge-functions.sql into the SQL editor.",
  );
  process.exit(1);
}

let ref = (process.env.SUPABASE_PROJECT_REF ?? "").trim();
if (!ref) {
  try {
    const host = new URL(process.env.SUPABASE_URL ?? "").hostname; // <ref>.supabase.co
    ref = host.split(".")[0] ?? "";
  } catch {
    /* handled below */
  }
}
if (!ref) {
  console.error("Could not determine the project ref (set SUPABASE_URL or SUPABASE_PROJECT_REF).");
  process.exit(1);
}

const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query: sql }),
});

const text = await res.text();
if (!res.ok) {
  console.error(`Failed (${res.status}): ${text.slice(0, 500)}`);
  process.exit(1);
}

console.log(`Applied edge functions to project ${ref} (HTTP ${res.status}).`);