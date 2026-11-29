// Security-primitive unit tests (offline, no network, no database, no funds).
//
//   npx tsx scripts/security-test.ts   (or: npm run security-test)
//
// Covers the SSRF egress guard (in production semantics), the request guard
// heuristics, the in-process rate limiter, IP extraction precedence, API-key
// masking, and the published company-detail invariants.

import {
  isAttackUserAgent,
  isTrapPath,
  isAllowedMethod,
  clientIp,
  rateLimit,
  noteStrike,
  strikeBlockRemaining,
} from "../src/lib/ratelimit";
import { maskApiKey, API_KEY_PREFIX } from "../src/lib/apikeys";
import { COMPANY } from "../src/lib/company";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(label: string, got: unknown, want: unknown): void {
  check(label, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

async function main(): Promise<void> {
  // urls.ts decides ALLOW_PRIVATE at module-load time, so the production
  // environment must be set BEFORE it is imported. A dynamic import guarantees
  // that ordering regardless of how the runner hoists static imports.
  process.env.NODE_ENV = "production";
  process.env.ALLOW_PRIVATE_WEBHOOK_URLS = "false";
  const { isAllowedOutboundUrl } = await import("../src/lib/urls");

  // ---- SSRF egress guard (production semantics) --------------------------
  console.log("isAllowedOutboundUrl (production)");
  eq("public https allowed", isAllowedOutboundUrl("https://merchant.example.com/webhook"), true);
  eq("public http allowed", isAllowedOutboundUrl("http://merchant.example.com/webhook"), true);
  eq("loopback refused", isAllowedOutboundUrl("http://127.0.0.1:6379"), false);
  eq("localhost refused", isAllowedOutboundUrl("http://localhost/admin"), false);
  eq("cloud metadata refused", isAllowedOutboundUrl("http://169.254.169.254/latest/meta-data"), false);
  eq("private 10/8 refused", isAllowedOutboundUrl("http://10.0.0.5/hook"), false);
  eq("private 172.16/12 refused", isAllowedOutboundUrl("http://172.20.1.1/hook"), false);
  eq("private 192.168/16 refused", isAllowedOutboundUrl("http://192.168.1.10/hook"), false);
  eq("CGNAT 100.64/10 refused", isAllowedOutboundUrl("http://100.100.100.100/hook"), false);
  eq("IPv6 loopback refused", isAllowedOutboundUrl("http://[::1]/hook"), false);
  eq("IPv6 ULA refused", isAllowedOutboundUrl("http://[fd12::1]/hook"), false);
  eq("decimal IPv4 spelling refused", isAllowedOutboundUrl("http://2130706433/hook"), false);
  eq("hex IPv4 spelling refused", isAllowedOutboundUrl("http://0x7f000001/hook"), false);
  eq("file: scheme refused", isAllowedOutboundUrl("file:///etc/passwd"), false);
  eq("gopher: scheme refused", isAllowedOutboundUrl("gopher://example.com/"), false);
  eq("malformed URL refused", isAllowedOutboundUrl("not a url"), false);
  eq(".internal suffix refused", isAllowedOutboundUrl("http://db.internal/hook"), false);

  // ---- request guard heuristics ------------------------------------------
  console.log("request guard");
  eq("sqlmap UA flagged", isAttackUserAgent("sqlmap/1.7"), true);
  eq("normal browser UA not flagged", isAttackUserAgent("Mozilla/5.0 (X11; Linux x86_64)"), false);
  eq("empty UA not flagged as tool", isAttackUserAgent(""), false);
  eq("/.env is a trap", isTrapPath("/.env"), true);
  eq("/wp-login.php is a trap", isTrapPath("/wp-login.php"), true);
  eq("/api/v1/payment is not a trap", isTrapPath("/api/v1/payment"), false);
  eq("GET allowed", isAllowedMethod("GET"), true);
  eq("POST allowed", isAllowedMethod("post"), true);
  eq("TRACE not allowed", isAllowedMethod("TRACE"), false);

  // ---- IP extraction precedence ------------------------------------------
  console.log("clientIp precedence");
  const ip = (headers: Record<string, string>) =>
    clientIp(new Request("https://x.test/", { headers }) as unknown as Request);
  eq(
    "cf-connecting-ip wins over spoofable X-Forwarded-For",
    ip({ "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "1.2.3.4" }),
    "203.0.113.9",
  );
  eq(
    "x-real-ip used when no cf header",
    ip({ "x-real-ip": "198.51.100.7", "x-forwarded-for": "1.2.3.4" }),
    "198.51.100.7",
  );
  eq(
    "right-most X-Forwarded-For entry used as last resort",
    ip({ "x-forwarded-for": "9.9.9.9, 5.6.7.8" }),
    "5.6.7.8",
  );
  eq("no headers -> unknown", ip({}), "unknown");

  // ---- rate limiter -------------------------------------------------------
  console.log("rateLimit fixed window");
  {
    const key = "test:rl:" + Math.random();
    eq("first hit allowed", rateLimit(key, 2, 60_000).allowed, true);
    eq("second hit allowed", rateLimit(key, 2, 60_000).allowed, true);
    const third = rateLimit(key, 2, 60_000);
    eq("third hit blocked", third.allowed, false);
    check("retryAfter is positive", third.retryAfterSec >= 1, String(third.retryAfterSec));
  }

  // ---- strike escalation --------------------------------------------------
  console.log("strike escalation");
  {
    const key = "test:strike:" + Math.random();
    eq("no block initially", strikeBlockRemaining(key), 0);
    for (let i = 0; i < 12; i++) noteStrike(key, 1);
    check(
      "blocked after enough strikes",
      strikeBlockRemaining(key) > 0,
      String(strikeBlockRemaining(key)),
    );
  }

  // ---- API-key masking ----------------------------------------------------
  console.log("maskApiKey");
  eq("mask keeps prefix and last 4", maskApiKey("9c2c"), `${API_KEY_PREFIX}••••9c2c`);
  eq("mask never echoes a full key", maskApiKey("9c2c").includes("deadbeef"), false);

  // ---- published company details -----------------------------------------
  console.log("company details");
  eq("isPlaceholder is false once details are published", COMPANY.isPlaceholder, false);
  for (const field of [
    "legalName",
    "registeredAddress",
    "governingLaw",
    "supportEmail",
    "contactEmail",
    "phone",
  ] as const) {
    check(
      `${field} is published (no placeholder markers)`,
      COMPANY[field].trim().length > 1 && !/pending verification|[\[\]]/.test(COMPANY[field]),
      COMPANY[field],
    );
  }
  check(
    "support and contact emails use the official domain",
    /^[^@\s]+@ignispayments\.in$/.test(COMPANY.supportEmail) &&
      /^[^@\s]+@ignispayments\.in$/.test(COMPANY.contactEmail),
    `${COMPANY.supportEmail} / ${COMPANY.contactEmail}`,
  );

  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});