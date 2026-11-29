// Live verification that the admin console now renders the gas / fee breakdown.
//
//   node scripts/verify-admin-fees.mjs
//
// Signs in as the operator account (same path a human takes: captcha -> verify
// -> admin login), then greps the rendered /admin HTML for the new fee rows.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = "https://ignispayments.in";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

function env() {
  const out = {};
  try {
    for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    /* ignore */
  }
  return out;
}

const sha = (s) => createHash("sha256").update(s).digest("hex");

async function post(path, body, cookie) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": UA,
      accept: "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { res, json, text };
}

async function main() {
  const e = env();
  const email = e.ADMIN_EMAIL;
  const password = e.ADMIN_PASSWORD;
  if (!email || !password) {
    console.log("RESULT: FAIL — ADMIN_EMAIL / ADMIN_PASSWORD missing from .env");
    process.exit(1);
  }

  // 1) Mint an admin captcha challenge.
  const ch = await post("/api/captcha/challenge", { purpose: "admin" });
  if (!ch.res.ok) {
    console.log(`challenge: HTTP ${ch.res.status} ${ch.text.slice(0, 200)}`);
    console.log("RESULT: FAIL");
    process.exit(1);
  }
  const c = ch.json;
  console.log(`challenge: mode=${c.mode} difficulty=${c.difficulty}`);

  // 2) Solve the proof of work (SHA-256(salt:counter) leading zeros).
  const prefix = "0".repeat(c.difficulty);
  let counter = 0;
  while (!sha(`${c.salt}:${counter}`).startsWith(prefix)) counter++;

  // 3) Solve the icon pick when the interactive tier was issued (target is public).
  let picks;
  if (c.mode === "interactive" && Array.isArray(c.tiles)) {
    picks = [c.tiles.indexOf(c.target)];
    console.log(`interactive: target=${c.target} pick=${picks[0]}`);
  }

  // 4) Exchange the solution for a single-use captcha token.
  const ver = await post("/api/captcha/verify", {
    token: c.token,
    counter: String(counter),
    picks,
  });
  if (!ver.res.ok || !ver.json?.ok) {
    console.log(`verify: HTTP ${ver.res.status} ${ver.text.slice(0, 200)}`);
    console.log("RESULT: FAIL");
    process.exit(1);
  }
  console.log(`verify: ok (counter=${counter})`);

  // 5) Admin login -> session cookie.
  const login = await post("/api/admin/login", {
    email,
    password,
    captchaToken: ver.json.token,
  });
  if (!login.res.ok) {
    console.log(`login: HTTP ${login.res.status} ${login.text.slice(0, 200)}`);
    console.log("RESULT: FAIL");
    process.exit(1);
  }
  const setCookies = login.res.headers.getSetCookie
    ? login.res.headers.getSetCookie()
    : [login.res.headers.get("set-cookie")].filter(Boolean);
  const cookie = setCookies.map((s) => s.split(";")[0]).join("; ");
  console.log(`login: ok (cookies=${setCookies.length})`);

  // 6) Fetch the rendered admin page.
  const admin = await fetch(BASE + "/admin", {
    headers: { "user-agent": UA, accept: "text/html", cookie },
    redirect: "manual",
  });
  const html = await admin.text();
  console.log(`admin: HTTP ${admin.status} bytes=${html.length}`);
  if (admin.status !== 200) {
    console.log("RESULT: FAIL — admin page did not render (not 200)");
    process.exit(1);
  }

  const checks = [
    "Gas fee (flat, every coin)",
    "Swap fee (non-settlement coins)",
    "USDT-BEP20 swap",
    "Withdrawal commission",
    "Price (USDT)",
    "Buyer sends",
    "Gas fee</th>",
    "Swap fee</th>",
    "Fees (USD)</th>",
    "Credit (USDT)",
    "Gas collected",
    "Swap collected",
    "Total fees collected",
    "Sweep gas spent",
    "Gas (BNB)</th>",
  ];
  let pass = 0;
  for (const needle of checks) {
    const ok = html.includes(needle);
    if (ok) pass++;
    console.log(`  ${ok ? "OK " : "MISS"} ${needle}`);
  }

  // Print the actual rendered values next to each label (tags stripped).
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
  const after = (label, n = 70) => {
    const i = text.indexOf(label);
    return i >= 0 ? text.slice(i, i + n) : "(label not found)";
  };
  console.log("---- rendered values ----");
  for (const label of [
    "Gas address",
    "Gas balance unavailable",
    "Gas collected",
    "Swap collected",
    "Total fees collected",
    "Sweep gas spent",
  ]) {
    console.log(`• ${after(label, 160)}`);
  }
  console.log("-------------------------");

  // Structural checks: the gas card must show a real address and a live,
  // non-zero BNB balance (the RPC failover fix). A dash / zero / "unavailable"
  // here means the balance read is still broken.
  const gasAddrShown = /0x[0-9a-fA-F]{40}/.test(after("Gas address", 60));
  const gasBal = after("Gas BNB", 40);
  const gasBalNum = (() => {
    const m = gasBal.match(/Gas BNB\s*([0-9]*\.?[0-9]+)/);
    return m ? Number(m[1]) : NaN;
  })();
  const gasBalOk = Number.isFinite(gasBalNum) && gasBalNum > 0;
  const noErr = !html.includes("Gas balance unavailable");
  const struct = [
    ["gas address rendered", gasAddrShown],
    ["gas BNB balance > 0", gasBalOk],
    ["no gas RPC error", noErr],
  ];
  for (const [name, ok] of struct) {
    if (ok) pass++;
    console.log(`  ${ok ? "OK " : "MISS"} ${name}`);
  }

  const total = checks.length + struct.length;
  console.log(`RESULT: ${pass === total ? "PASS" : "PARTIAL"} (${pass}/${total})`);
  process.exit(pass === total ? 0 : 1);
}

main().catch((err) => {
  console.log("RESULT: FAIL — " + (err?.message ?? err));
  process.exit(1);
});