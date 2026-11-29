// Live CAPTCHA verification against a deployed gateway.
//
//   BASE=https://cryptopay.dpdns.org node scripts/captcha-live.mjs
//
// Proves, end to end, that the self-hosted CAPTCHA works on the edge:
//   * a browser-like request gets the invisible proof-of-work tier,
//   * a solved proof of work is exchanged for a one-time result token,
//   * the token is bound to its purpose (a login token is refused on sign-up),
//   * sign-up without a token is refused before touching the database,
//   * a suspicious request escalates to the interactive icon tier, and the
//     wrong icon is rejected while the right one succeeds.
//
// It creates one throwaway merchant and removes it again on exit.

import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.BASE ?? "https://cryptopay.dpdns.org").replace(/\/+$/, "");

function loadEnvFile(file) {
  const out = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 0) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

const env = { ...loadEnvFile(path.join(ROOT, ".env")), ...process.env };
const supabaseUrl = (env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SECRET_KEY ?? "";

let pass = 0;
let fail = 0;
function check(label, ok, detail = "") {
  if (ok) {
    pass++;
    console.log(`  \u2713 ${label}`);
  } else {
    fail++;
    console.log(`  \u2717 ${label}${detail ? ` \u2014 ${detail}` : ""}`);
  }
}

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BROWSER_HEADERS = {
  "content-type": "application/json",
  "user-agent": BROWSER_UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "en-US,en;q=0.9",
};

// A short, non-attack UA is "suspicious" (no real browser sends one) but is not
// attack tooling, so the worker guard lets it through and the CAPTCHA escalates.
const SUSPICIOUS_HEADERS = { ...BROWSER_HEADERS, "user-agent": "probe/1" };

function solvePow(salt, difficulty) {
  const prefix = "0".repeat(difficulty);
  for (let i = 0; i < 40_000_000; i++) {
    if (createHash("sha256").update(`${salt}:${i}`).digest("hex").startsWith(prefix)) {
      return String(i);
    }
  }
  throw new Error("could not solve proof of work");
}

async function post(pathname, body, headers = BROWSER_HEADERS) {
  const res = await fetch(`${BASE}${pathname}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function getChallenge(headers, purpose = "signup") {
  const { res, data } = await post("/api/captcha/challenge", { purpose }, headers);
  if (!res.ok) throw new Error(`challenge failed: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const stamp = Date.now();
const email = `captcha_live_${stamp}@test.dev`;

async function cleanup() {
  if (!supabaseUrl || !supabaseKey) return;
  const base = supabaseUrl + "/rest/v1";
  const H = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    "Content-Type": "application/json",
  };
  const findRes = await fetch(
    `${base}/Merchant?select=id&email=eq.${encodeURIComponent(email)}`,
    { headers: H },
  );
  const rows = await findRes.json().catch(() => []);
  if (!Array.isArray(rows) || rows.length === 0) return;
  const id = rows[0].id;
  for (const [table, col] of [
    ["Payment", "merchantId"],
    ["ApiKey", "merchantId"],
    ["SweepDestination", "merchantId"],
    ["WebhookDelivery", "merchantId"],
    ["Sweep", "merchantId"],
  ]) {
    await fetch(`${base}/${table}?${col}=eq.${id}`, { method: "DELETE", headers: H });
  }
  await fetch(`${base}/Merchant?id=eq.${id}`, { method: "DELETE", headers: H });
  console.log(`  \u00b7 cleaned up merchant ${id}`);
}

async function main() {
  console.log(`Live CAPTCHA check against ${BASE}\n`);

  // 1. challenge shape (browser-like -> invisible)
  const ch = await getChallenge(BROWSER_HEADERS);
  check(
    "browser request gets the invisible tier",
    ch.mode === "invisible",
    `mode=${ch.mode}`,
  );
  check(
    "challenge carries token + salt + difficulty",
    typeof ch.token === "string" && typeof ch.salt === "string" && ch.difficulty > 0,
  );

  // 2. verify a solved proof of work
  const counter = solvePow(ch.salt, ch.difficulty);
  const verified = await post(
    "/api/captcha/verify",
    { token: ch.token, counter },
    BROWSER_HEADERS,
  );
  check(
    "solved proof of work yields a result token",
    verified.res.ok && verified.data.ok === true && typeof verified.data.token === "string",
    `status=${verified.res.status} ${JSON.stringify(verified.data)}`,
  );
  const token = verified.data.token;

  // 3. sign-up without a token is refused
  const noToken = await post("/api/auth/signup", {
    email: `captcha_notoken_${stamp}@test.dev`,
    password: "supersecret123",
    name: "Captcha No Token",
  });
  check(
    "sign-up without a token is refused (400 CAPTCHA_FAILED)",
    noToken.res.status === 400 && noToken.data.code === "CAPTCHA_FAILED",
    `status=${noToken.res.status} code=${noToken.data.code}`,
  );

  // 4. sign-up with the freshly solved token succeeds
  const good = await post("/api/auth/signup", {
    email,
    password: "supersecret123",
    name: "Captcha Live",
    captchaToken: token,
  });
  check(
    "sign-up with a valid token succeeds",
    good.res.status === 200 && typeof good.data.firstApiKey?.apiKey === "string",
    `status=${good.res.status} ${JSON.stringify(good.data).slice(0, 160)}`,
  );

  // 5. a token is bound to its purpose: a login token cannot be spent on sign-up
  const loginCh = await getChallenge(BROWSER_HEADERS, "login");
  const loginVerified = await post(
    "/api/captcha/verify",
    { token: loginCh.token, counter: solvePow(loginCh.salt, loginCh.difficulty) },
    BROWSER_HEADERS,
  );
  const crossPurpose = await post("/api/auth/signup", {
    email: `captcha_purpose_${stamp}@test.dev`,
    password: "supersecret123",
    name: "Captcha Purpose",
    captchaToken: loginVerified.data.token,
  });
  check(
    "a token is refused for the wrong purpose (400 CAPTCHA_FAILED)",
    crossPurpose.res.status === 400 && crossPurpose.data.code === "CAPTCHA_FAILED",
    `status=${crossPurpose.res.status} code=${crossPurpose.data.code}`,
  );

  // 6. suspicious request -> interactive tier, wrong pick rejected, right pick ok
  const attackCh = await getChallenge(SUSPICIOUS_HEADERS);
  check(
    "suspicious request escalates to the interactive tier",
    attackCh.mode === "interactive" && Array.isArray(attackCh.tiles) && attackCh.tiles.length === 9,
    `mode=${attackCh.mode} tiles=${attackCh.tiles?.length}`,
  );

  if (attackCh.mode === "interactive" && Array.isArray(attackCh.tiles)) {
    const answer = attackCh.tiles.indexOf(attackCh.target);
    const c2 = solvePow(attackCh.salt, attackCh.difficulty);

    const wrong = await post(
      "/api/captcha/verify",
      { token: attackCh.token, counter: c2, picks: [(answer + 1) % attackCh.tiles.length] },
      SUSPICIOUS_HEADERS,
    );
    check(
      "wrong icon is rejected (WRONG_PICK)",
      wrong.res.status === 400 && wrong.data.code === "WRONG_PICK",
      `status=${wrong.res.status} code=${wrong.data.code}`,
    );

    const right = await post(
      "/api/captcha/verify",
      { token: attackCh.token, counter: c2, picks: [answer] },
      SUSPICIOUS_HEADERS,
    );
    check(
      "correct icon yields a result token",
      right.res.ok && right.data.ok === true && typeof right.data.token === "string",
      `status=${right.res.status} ${JSON.stringify(right.data)}`,
    );
  }
}

async function run() {
  try {
    await main();
  } catch (err) {
    fail++;
    console.log(`  \u2717 UNCAUGHT \u2014 ${err.stack ?? err.message}`);
  } finally {
    try {
      await cleanup();
    } catch (err) {
      console.log(`  ! cleanup failed: ${err.message}`);
    }
  }
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail === 0 ? 0 : 1);
}

void run();
