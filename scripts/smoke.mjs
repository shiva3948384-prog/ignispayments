// Smoke test for the IgnisPayments merchant API (Phase 1).
// Usage: node scripts/smoke.mjs   (run while `npm run dev` is up)
const BASE = process.env.BASE ?? "http://localhost:3000";
import { solveCaptcha } from "./lib/captcha-solver.mjs";

let cookie = "";
function remember(res) {
  const set = res.headers.getSetCookie?.() ?? [];
  for (const c of set) {
    const pair = c.split(";")[0];
    if (pair.startsWith("cp_session=")) cookie = pair;
  }
}
async function j(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text.slice(0, 200) };
  }
}
async function call(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
      ...(opts.headers ?? {}),
    },
  });
  remember(res);
  return { status: res.status, body: await j(res) };
}

const email = `smoke_${Date.now()}@test.dev`;
console.log("BASE =", BASE, "| email =", email);

const signup = await call("/api/auth/signup", {
  method: "POST",
  body: JSON.stringify({
    email,
    password: "supersecret123",
    name: "Smoke Test",
    captchaToken: await solveCaptcha(BASE, "signup"),
  }),
});
console.log("1. signup        ->", signup.status, signup.body.error ?? "ok");
const apiKey = signup.body.firstApiKey?.apiKey;
console.log("   firstApiKey    ->", apiKey ? `${apiKey.slice(0, 12)}...` : undefined);

// The API requires a verified email. When Supabase service creds are in the
// environment, mark this throwaway merchant verified (a headless run cannot
// click the emailed link).
const merchantId = signup.body.merchant?.id;
if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && merchantId) {
  const sb = process.env.SUPABASE_URL.replace(/\/+$/, "");
  await fetch(`${sb}/rest/v1/Merchant?id=eq.${merchantId}`, {
    method: "PATCH",
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({ emailVerified: true }),
  });
}

const auth = { Authorization: `Bearer ${apiKey}` };

const ping = await call("/api/v1/ping", { headers: auth });
console.log("2. v1 ping       ->", ping.status, ping.body.ok ? `ok (${ping.body.currencies} currencies)` : ping.body.error);

const currencies = await call("/api/v1/currencies", {
  headers: auth,
});
console.log("3. v1 currencies ->", currencies.status, "count =", currencies.body.currencies?.length);

const pingHeader = await call("/api/v1/ping", {
  headers: { "X-API-Key": apiKey },
});
console.log("4. v1 ping (hdr) ->", pingHeader.status, pingHeader.body.ok ? "ok" : pingHeader.body.error);

const pingBad = await call("/api/v1/ping", {
  headers: { Authorization: "Bearer igp_live_wrong" },
});
console.log("5. v1 ping (bad) ->", pingBad.status, "(expected 401)");

const list = await call("/api/keys");
console.log("6. list keys     ->", list.status, "count =", list.body.keys?.length);

const created = await call("/api/keys", {
  method: "POST",
  body: JSON.stringify({ label: "Production" }),
});
console.log("7. create key    ->", created.status, created.body.key?.apiKey ? "returned once" : "missing");

const revoked = await call("/api/keys", {
  method: "DELETE",
  body: JSON.stringify({ id: created.body.key?.id }),
});
console.log("8. revoke key    ->", revoked.status, revoked.body.ok ? "revoked" : revoked.body.error);

const badLogin = await call("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({
    email,
    password: "wrong-password",
    captchaToken: await solveCaptcha(BASE, "login"),
  }),
});
console.log("9. bad login     ->", badLogin.status, "(expected 401)");

const goodLogin = await call("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({
    email,
    password: "supersecret123",
    captchaToken: await solveCaptcha(BASE, "login"),
  }),
});
console.log("10. good login   ->", goodLogin.status, goodLogin.body.merchant?.email);

const wallets = await call("/api/dashboard/wallets");
console.log("11. wallets      ->", wallets.status, "count =", wallets.body.wallets?.length);
for (const id of ["BTC", "ETH", "USDT.TRC20", "SOL"]) {
  const w = wallets.body.wallets?.find((x) => x.id === id);
  console.log(`    ${id.padEnd(12)} ${w?.address ?? w?.error}`);
}

const orderId = "ORD-" + Date.now();
const payCreated = await call("/api/v1/payment", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({
    amount: "49.99",
    currency: "USDT",
    network: "TRC20",
    order_id: orderId,
    callback_url: "https://example.com/ipn",
  }),
});
console.log("12. create pay   ->", payCreated.status, payCreated.body.payment_id ?? payCreated.body.error);
console.log(`    ${payCreated.body.currency}/${payCreated.body.network} ${payCreated.body.amount} -> ${payCreated.body.address}`);
console.log(`    checkout: ${payCreated.body.checkout_url}`);

const gotPay = await call(`/api/v1/payment/${payCreated.body.payment_id}`, {
  headers: auth,
});
console.log("13. get pay      ->", gotPay.status, gotPay.body.status);

const listed = await call("/api/v1/payments", { headers: auth });
console.log("14. list pays    ->", listed.status, "total =", listed.body.total);

const pub = await call(`/api/pay/${payCreated.body.payment_id}`);
console.log("15. public status ->", pub.status, pub.body.status, "addr ok:", !!pub.body.address);

const dup = await call("/api/v1/payment", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({ amount: "1", currency: "BTC", order_id: orderId }),
});
console.log("16. dup order    ->", dup.status, "(expected 409)");

const badAmt = await call("/api/v1/payment", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({ amount: "-5", currency: "ETH" }),
});
console.log("17. bad amount   ->", badAmt.status, "(expected 400)");

console.log("\nDone.");
