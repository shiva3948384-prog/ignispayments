// End-to-end smoke test against a running edge deployment (wrangler dev or the
// live workers.dev URL). Drives the real HTTP surface — signup, dashboard, API
// keys, the /api/v1 merchant API, hosted checkout, sweep destinations, webhook
// settings and the admin console — then removes the throwaway merchant.
//
//   # 1) build + start the Worker locally
//   npm run cf:build
//   npx wrangler dev --port 8787
//
//   # 2) in another terminal
//   npm run e2e:edge                 # defaults to http://127.0.0.1:8787
//   E2E_BASE=https://cryptopay.<sub>.workers.dev npm run e2e:edge
//
// Reads ADMIN_PASSWORD from .dev.vars (local) or the environment, and the
// Supabase service key from .env / the environment for cleanup.

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { solveCaptcha } from "./lib/captcha-solver.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.E2E_BASE ?? "http://127.0.0.1:8787").replace(/\/+$/, "");

function loadEnvFile(file) {
  const out = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

const env = { ...loadEnvFile(path.join(ROOT, ".env")), ...process.env };
const devVars = loadEnvFile(path.join(ROOT, ".dev.vars"));
const adminPassword = devVars.ADMIN_PASSWORD || env.ADMIN_PASSWORD;
const adminEmail = devVars.ADMIN_EMAIL || env.ADMIN_EMAIL || "adminauth@ignispayments.in";
const supabaseUrl = env.SUPABASE_URL;
const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY;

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

const jar = new Map();
function remember(res) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function req(pathname, { method = "GET", body, headers = {}, useCookies = false } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (useCookies && jar.size) h.Cookie = cookieHeader();
  const res = await fetch(BASE + pathname, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  if (useCookies) remember(res);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    /* html */
  }
  return { res, text, json, status: res.status };
}

const stamp = Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
const email = `e2e_${stamp}@example.com`;
const password = "correct horse battery staple";

async function main() {
  // health / database
  const health = await req("/api/health");
  check(
    "GET /api/health -> db up",
    health.status === 200 && health.json?.db === "up",
    `status=${health.status} db=${health.json?.db}`,
  );

  // signup + session
  const signup = await req("/api/auth/signup", {
    method: "POST",
    body: {
      email,
      password,
      name: "E2E Merchant",
      captchaToken: await solveCaptcha(BASE, "signup"),
    },
    useCookies: true,
  });
  check(
    "POST /api/auth/signup",
    (signup.status === 200 || signup.status === 201) && Boolean(jar.get("cp_session")),
    `status=${signup.status} cookie=${jar.has("cp_session")} ${signup.text.slice(0, 120)}`,
  );

  // The API now refuses requests from unverified merchants. A headless test
  // cannot click the emailed link, so mark this throwaway merchant verified
  // directly with the service-role key.
  const merchantId = signup.json?.merchant?.id;
  if (supabaseUrl && supabaseKey && merchantId) {
    await fetch(`${supabaseUrl}/rest/v1/Merchant?id=eq.${merchantId}`, {
      method: "PATCH",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ emailVerified: true }),
    });
  }

  const dash = await req("/dashboard", { useCookies: true });
  check("GET /dashboard (session)", dash.status === 200, `status=${dash.status}`);

  // API keys
  const keyRes = await req("/api/keys", { method: "POST", body: { label: "E2E" }, useCookies: true });
  const apiKey = keyRes.json?.key?.apiKey;
  check("POST /api/keys (returns key once)", Boolean(apiKey), `status=${keyRes.status}`);

  const keyLast4 = apiKey ? String(apiKey).slice(-4) : "";
  const keysList = await req("/api/keys", { useCookies: true });
  check(
    "GET /api/keys lists the new key",
    keysList.status === 200 && keysList.json?.keys?.some?.((k) => k.keyLast4 === keyLast4),
    `status=${keysList.status}`,
  );

  const auth = { Authorization: `Bearer ${apiKey}` };

  // v1 API
  const ping = await req("/api/v1/ping", { headers: auth });
  check("GET /api/v1/ping (Bearer auth)", ping.status === 200 && ping.json?.ok === true, `status=${ping.status}`);

  const currencies = await req("/api/v1/currencies", { headers: auth });
  check(
    "GET /api/v1/currencies",
    currencies.status === 200 && Array.isArray(currencies.json?.currencies) && currencies.json.currencies.length > 0,
    `status=${currencies.status} n=${currencies.json?.currencies?.length}`,
  );

  const orderId = `ord_${stamp}`;
  const pay = await req("/api/v1/payment", {
    method: "POST",
    headers: auth,
    body: { amount: "12.5", currency: "USDT", network: "BEP20", order_id: orderId, expires_in: 3600 },
  });
  const paymentId = pay.json?.payment_id;
  const address = pay.json?.address;
  check(
    "POST /api/v1/payment",
    pay.status === 200 && Boolean(paymentId && address) && pay.json?.status === "waiting",
    `status=${pay.status} ${pay.text.slice(0, 200)}`,
  );

  const dup = await req("/api/v1/payment", {
    method: "POST",
    headers: auth,
    body: { amount: "1", currency: "USDT", network: "BEP20", order_id: orderId },
  });
  check("POST /api/v1/payment duplicate order -> 409", dup.status === 409, `status=${dup.status}`);

  const paymentDetail = await req(`/api/v1/payment/${paymentId}`, { headers: auth });
  check(
    "GET /api/v1/payment/{id}",
    paymentDetail.status === 200 && paymentDetail.json?.payment_id === paymentId,
    `status=${paymentDetail.status}`,
  );

  const list = await req("/api/v1/payments", { headers: auth });
  check(
    "GET /api/v1/payments",
    list.status === 200 && list.json?.total >= 1 && list.json?.payments?.some?.((p) => p.payment_id === paymentId),
    `status=${list.status} total=${list.json?.total}`,
  );

  // hosted checkout + public status feed
  const payPage = await req(`/pay/${paymentId}`);
  check("GET /pay/{id} (checkout HTML)", payPage.status === 200 && /IgnisPayments/.test(payPage.text), `status=${payPage.status}`);

  const payFeed = await req(`/api/pay/${paymentId}`);
  check(
    "GET /api/pay/{id} (status feed)",
    payFeed.status === 200 && payFeed.json?.status === "waiting" && payFeed.json?.address === address,
    `status=${payFeed.status}`,
  );

  // The status feed performs a throttled on-chain re-read; a second poll must
  // stay clean (no crash, no accidental status change) for an unpaid invoice.
  const payFeed2 = await req(`/api/pay/${paymentId}`);
  check(
    "status feed re-checks chain safely",
    payFeed2.status === 200 &&
      payFeed2.json?.status === "waiting" &&
      Number(payFeed2.json?.amount_received) === 0,
    `status=${payFeed2.status} body=${payFeed2.text.slice(0, 120)}`,
  );

  // Checkout must show the order code and the payment reference on every order.
  check(
    "checkout shows order code + reference",
    /Order code/.test(payPage.text) &&
      /Reference/.test(payPage.text) &&
      payPage.text.includes(orderId) &&
      payPage.text.includes(paymentId),
    `order=${payPage.text.includes(orderId)} ref=${payPage.text.includes(paymentId)}`,
  );

  // dashboard pages
  for (const page of ["/dashboard/payments", "/dashboard/api-keys", "/dashboard/wallets", "/dashboard/webhooks", "/dashboard/sweep"]) {
    const r = await req(page, { useCookies: true });
    check(`GET ${page}`, r.status === 200, `status=${r.status}`);
  }

  // webhook settings (findUnique -> updateMany -> findUniqueOrThrow + findMany)
  const webhooksApi = await req("/api/webhooks", { useCookies: true });
  check(
    "GET /api/webhooks (secret + deliveries)",
    webhooksApi.status === 200 && String(webhooksApi.json?.secret ?? "").startsWith("whsec_"),
    `status=${webhooksApi.status} secret=${String(webhooksApi.json?.secret ?? "").slice(0, 12)}`,
  );

  // wallets (public addresses only)
  const walletsApi = await req("/api/dashboard/wallets", { useCookies: true });
  check(
    "GET /api/dashboard/wallets",
    walletsApi.status === 200 && Array.isArray(walletsApi.json?.wallets) && walletsApi.json.wallets.length > 0,
    `status=${walletsApi.status}`,
  );

  // sweep destinations (compound-unique upsert)
  const destGet = await req("/api/sweep-destinations", { useCookies: true });
  check(
    "GET /api/sweep-destinations",
    destGet.status === 200 && Array.isArray(destGet.json?.chains) && destGet.json.chains.length > 0,
    `status=${destGet.status}`,
  );

  const destPost = await req("/api/sweep-destinations", {
    method: "POST",
    body: { chainKey: "tron", address: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" },
    useCookies: true,
  });
  check("POST /api/sweep-destinations (tron)", destPost.status === 200 && destPost.json?.ok === true, `status=${destPost.status}`);

  const destGet2 = await req("/api/sweep-destinations", { useCookies: true });
  check(
    "GET /api/sweep-destinations reflects save",
    destGet2.json?.destinations?.some?.((d) => d.chainKey === "tron"),
    `destinations=${JSON.stringify(destGet2.json?.destinations)}`,
  );

  const sweepsApi = await req("/api/dashboard/sweeps", { useCookies: true });
  check("GET /api/dashboard/sweeps", sweepsApi.status === 200, `status=${sweepsApi.status}`);

  // custodial policy: merchants must not self-sweep deposits to their own wallet
  const sweepBlocked = await req("/api/v1/sweep", {
    method: "POST",
    headers: auth,
    body: { payment_id: paymentId },
  });
  check(
    "POST /api/v1/sweep blocked (custodial)",
    sweepBlocked.status === 403,
    `status=${sweepBlocked.status}`,
  );

  const dashSweepBlocked = await req("/api/dashboard/sweeps", {
    method: "POST",
    body: { paymentId },
    useCookies: true,
  });
  check(
    "POST /api/dashboard/sweeps blocked (custodial)",
    dashSweepBlocked.status === 403,
    `status=${dashSweepBlocked.status}`,
  );

  // admin console
  const adminLoginPage = await req("/admin/login");
  check("GET /admin/login (page)", adminLoginPage.status === 200, `status=${adminLoginPage.status}`);

  const adminLogin = await req("/api/admin/login", {
    method: "POST",
    body: { email: adminEmail, password: adminPassword, captchaToken: await solveCaptcha(BASE, "admin") },
    useCookies: true,
  });
  check(
    "POST /api/admin/login",
    adminLogin.status === 200 && Boolean(jar.get("cp_admin")),
    `status=${adminLogin.status} cookie=${jar.has("cp_admin")}`,
  );

  const adminPage = await req("/admin", { useCookies: true });
  check("GET /admin (operator console)", adminPage.status === 200, `status=${adminPage.status}`);

  // logout
  const logout = await req("/api/auth/logout", { method: "POST", useCookies: true });
  check("POST /api/auth/logout", logout.status === 200 || logout.status === 204, `status=${logout.status}`);

  // security guard (worker-level, runs before every route)
  const home = await req("/");
  check(
    "guard: security headers on responses",
    home.res.headers.get("x-content-type-options") === "nosniff" &&
      home.res.headers.get("x-frame-options") === "DENY",
    `xcto=${home.res.headers.get("x-content-type-options")} xfo=${home.res.headers.get("x-frame-options")}`,
  );

  const trap = await req("/.env");
  check("guard: honeypot path is 404", trap.status === 404, `status=${trap.status}`);

  const scanner = await req("/", { headers: { "User-Agent": "sqlmap/1.7#stable" } });
  check("guard: attack tooling is blocked", scanner.status === 403, `status=${scanner.status}`);
}

async function cleanup() {
  if (!supabaseUrl || !supabaseKey) return;
  const base = supabaseUrl.replace(/\/+$/, "") + "/rest/v1";
  const H = { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, "Content-Type": "application/json" };
  const findRes = await fetch(`${base}/Merchant?select=id&email=eq.${encodeURIComponent(email)}`, { headers: H });
  const rows = await findRes.json();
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

async function run() {
  console.log(`E2E against ${BASE}\n`);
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