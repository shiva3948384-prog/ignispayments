// Live "will it actually work?" readiness check against a deployed gateway.
//
//   BASE=https://cryptopay.dpdns.org node scripts/readiness-live.mjs
//
// It creates a throwaway merchant, then exercises the real production path:
//   1. sign up (with CAPTCHA) and receive an API key
//   2. confirm the API key works (/api/v1/ping)
//   3. derive a deposit address for EVERY supported currency (wallet engine)
//   4. create a payment for every currency (edge CPU + APP_URL + DB)
//   5. poll the public status endpoint for a few chains (on-demand on-chain
//      check running on the edge, not just the DB)
//   6. verify checkout URLs point at the configured APP_URL
// and finally removes the merchant.
//
// This is the closest thing to "real details are in, does money flow?" short of
// sending an actual on-chain transaction.

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { solveCaptcha } from "./lib/captcha-solver.mjs";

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

async function api(pathname, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const stamp = Date.now();
const email = `readiness_${stamp}@test.dev`;
const password = "supersecret123";
let apiKey = "";
let merchantId = "";

// The gateway is USDT-BEP20 only: this id must be accepted.
const SUPPORTED = ["USDT.BEP20"];

// Every other id must be rejected by the payment API (single-asset policy).
const REJECTED = [
  "BTC",
  "ETH",
  "USDT.TRC20",
  "USDT.ERC20",
  "USDC.ERC20",
  "USDC.SOL",
  "BNB",
  "POL",
  "AVAX",
  "TRX",
  "LTC",
  "DOGE",
  "BCH",
  "SOL",
  "TON",
  "DAI.ERC20",
  "LINK.ERC20",
];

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
    ["WebhookDelivery", "merchantId"],
    ["Sweep", "merchantId"],
    ["SweepDestination", "merchantId"],
    ["Payment", "merchantId"],
    ["ApiKey", "merchantId"],
  ]) {
    await fetch(`${base}/${table}?${col}=eq.${id}`, { method: "DELETE", headers: H });
  }
  await fetch(`${base}/Merchant?id=eq.${id}`, { method: "DELETE", headers: H });
  console.log(`  \u00b7 cleaned up merchant ${id}`);
}

async function main() {
  console.log(`Live readiness check against ${BASE}\n`);

  // 1. sign up
  const token = await solveCaptcha(BASE, "signup");
  const signup = await api("/api/auth/signup", {
    method: "POST",
    body: { email, password, name: "Readiness Check", captchaToken: token },
  });
  apiKey = signup.data?.firstApiKey?.apiKey ?? "";
  merchantId = signup.data?.merchant?.id ?? "";
  check(
    "sign-up returns a live API key (igp_live_)",
    signup.status === 200 && apiKey.startsWith("igp_live_"),
    `status=${signup.status} key=${apiKey ? apiKey.slice(0, 8) + "..." : "none"}`,
  );
  if (!apiKey) {
    console.log(`    body: ${JSON.stringify(signup.data).slice(0, 200)}`);
    return;
  }

  const auth = { Authorization: `Bearer ${apiKey}` };

  // Email verification gate: mark the throwaway merchant verified via the
  // service-role key (a headless run cannot click the emailed link).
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

  // 2. API key works
  const ping = await api("/api/v1/ping", { headers: auth });
  check(
    "API key authenticates (/api/v1/ping)",
    ping.status === 200 && ping.data.ok === true,
    `status=${ping.status}`,
  );
  console.log(`    supported currencies: ${ping.data.currencies ?? "?"}`);

  // 3. create a USDT-BEP20 payment -> derives an address on the edge
  const created = [];
  for (const id of SUPPORTED) {
    const res = await api("/api/v1/payment", {
      method: "POST",
      headers: auth,
      body: { amount: "1", currency: id, order_id: `ready-${stamp}-${id}` },
    });
    const ok = res.status === 200 && typeof res.data.address === "string" && res.data.address.length > 0;
    if (ok) created.push(res.data);
    check(
      `payment + address derived: ${id}`,
      ok,
      `status=${res.status} ${res.data?.error ?? ""}`,
    );
  }

  // 3b. every other asset must be rejected (USDT-BEP20-only policy)
  for (const id of REJECTED) {
    const res = await api("/api/v1/payment", {
      method: "POST",
      headers: auth,
      body: { amount: "1", currency: id, order_id: `ready-rej-${stamp}-${id}` },
    });
    check(
      `unsupported asset rejected: ${id}`,
      res.status === 400,
      `status=${res.status}`,
    );
  }

  // 4. checkout URLs use the configured APP_URL
  const expectedHost = new URL(BASE).host;
  const badCheckout = created.filter((p) => {
    try {
      return new URL(p.checkout_url).host !== expectedHost;
    } catch {
      return true;
    }
  });
  check(
    `checkout_url host is ${expectedHost}`,
    created.length > 0 && badCheckout.length === 0,
    badCheckout.length ? `${badCheckout.length} wrong, e.g. ${badCheckout[0]?.checkout_url}` : "",
  );

  // 5. deposit address is a mainnet BSC/EVM address
  const bep20 = created[0];
  check(
    "USDT-BEP20 deposit address is EVM mainnet (0x + 40 hex)",
    Boolean(bep20) && /^0x[0-9a-fA-F]{40}$/.test(bep20.address),
    bep20?.address ?? "none",
  );

  // 6. on-demand on-chain check on the edge (public status endpoint)
  if (bep20) {
    const st = await api(`/api/pay/${bep20.payment_id}`);
    check(
      `edge chain check via /api/pay: ${bep20.currency_id}`,
      st.status === 200 && typeof st.data.status === "string",
      `status=${st.status} pay=${st.data.status ?? st.data.error}`,
    );
  }

  // 7. buyer-driven "check now": the checkout page ships the button, and the
  //    forced status endpoint answers with a fresh (chain-walked) result.
  if (bep20) {
    const page = await fetch(bep20.checkout_url);
    const html = await page.text();
    check(
      "checkout page ships the buyer's check-now button",
      page.ok && /check now/i.test(html),
      `status=${page.status}`,
    );
    check(
      "checkout page warns buyers to stay until complete",
      page.ok && /Keep this page open until it shows/i.test(html),
      `status=${page.status}`,
    );

    const forced = await api(`/api/pay/${bep20.payment_id}?force=1`);
    check(
      "forced status check (?force=1) returns a fresh result",
      forced.status === 200 && typeof forced.data.checked === "boolean",
      `status=${forced.status} checked=${forced.data.checked}`,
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