// Observability & distributed rate-limiting tests — offline, no network.
//
//   npx tsx scripts/observability-test.ts   (or: npm run observability-test)
//
// Covers:
//   * structured-log sanitisation (no credential ever reaches a log line);
//   * IP masking and query-string stripping helpers;
//   * correlation-id handling;
//   * the shared rate-limiter's fixed-window decision;
//   * multi-instance behaviour via a shared counter store;
//   * fail-safe behaviour when the shared store is unavailable.

import { logEvent, sanitize, maskIpForLog, safePath, requestIdFrom } from "../src/lib/log";
import {
  checkRateLimit,
  decide,
  MemoryCounterStore,
  _setStoreForTests,
  _resetSharedStoreForTests,
  type CounterStore,
} from "../src/lib/ratelimit-store";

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
  // ---- log sanitisation ----------------------------------------------------
  console.log("log sanitisation");
  const clean = sanitize({
    password: "hunter2",
    sessionId: "sess_abc",
    apiKey: "igp_live_xyz",
    authorization: "Bearer secret",
    cookie: "cp_session=abc",
    mnemonic: "twelve words here",
    privateKey: "0xdeadbeef",
    recoveryCode: "ABCD-EFGH",
    request_id: "req_123",
    ip: "203.0.113.9",
    merchant_id: "m_1",
    nested: { token: "t", note: "ok" },
  });
  for (const secret of ["password", "sessionId", "apiKey", "authorization", "cookie", "mnemonic", "privateKey", "recoveryCode"]) {
    eq(`${secret} redacted`, clean[secret], "[redacted]");
  }
  eq("request_id kept", clean.request_id, "req_123");
  eq("ip kept in field form", clean.ip, "203.0.113.9");
  eq("nested token redacted", (clean.nested as Record<string, unknown>).token, "[redacted]");
  eq("nested safe value kept", (clean.nested as Record<string, unknown>).note, "ok");

  // A long opaque blob is truncated, never echoed whole.
  const long = sanitize({ note: "x".repeat(500) });
  check("long values truncated", String(long.note).length < 400);

  console.log("log field helpers");
  eq("IPv4 masked", maskIpForLog("203.0.113.5"), "203.0.x.x");
  eq("IPv6 masked", maskIpForLog("2001:db8:1234::1"), "2001:db8::…");
  eq("missing ip -> unknown", maskIpForLog(null), "unknown");
  eq("query string stripped", safePath("https://ignispayments.in/verify?token=SECRET"), "/verify");
  eq("invalid url -> /", safePath("not a url"), "/");

  const inbound = new Request("https://x/", { headers: { "x-request-id": "abc-123-xyz-789" } });
  eq("valid inbound id reused", requestIdFrom(inbound), "abc-123-xyz-789");
  const none = new Request("https://x/");
  const minted = requestIdFrom(none);
  check("id minted when absent", /^[0-9a-f-]{20,}$/i.test(minted));

  // logEvent must never throw on a circular field.
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  let threw = false;
  try {
    logEvent("info", "test.event", { request_id: "r1", data: circular });
  } catch {
    threw = true;
  }
  check("logEvent never throws", !threw);

  // ---- shared rate limiter -------------------------------------------------
  console.log("shared rate limiter: decision");
  eq("within limit allowed", decide(3, 5, Date.now() + 1000, Date.now()).allowed, true);
  eq("at limit allowed", decide(5, 5, Date.now() + 1000, Date.now()).allowed, true);
  const over = decide(6, 5, Date.now() + 1000, Date.now());
  eq("over limit denied", over.allowed, false);
  check("retry-after positive", over.retryAfterSec >= 1);

  console.log("shared rate limiter: multi-instance");
  // One store models the shared backend; two limiters model two app instances.
  const shared = new MemoryCounterStore();
  const instanceA = async () => {
    const { count, resetAt } = await shared.hit("acct:1", 60_000, Date.now());
    return decide(count, 3, resetAt, Date.now()).allowed;
  };
  const instanceB = async () => {
    const { count, resetAt } = await shared.hit("acct:1", 60_000, Date.now());
    return decide(count, 3, resetAt, Date.now()).allowed;
  };
  const results = [
    await instanceA(),
    await instanceB(),
    await instanceA(),
    await instanceB(),
  ];
  eq("shared limit enforced across instances", results.join(","), "true,true,true,false");

  // Separate keys do not interfere.
  const other = await shared.hit("acct:2", 60_000, Date.now());
  eq("separate key counted independently", other.count, 1);

  console.log("shared rate limiter: concurrency");
  const burst = new MemoryCounterStore();
  const hits = await Promise.all(
    Array.from({ length: 50 }, () => burst.hit("flood:1", 60_000, Date.now())),
  );
  const maxCount = Math.max(...hits.map((h) => h.count));
  eq("50 concurrent hits counted exactly", maxCount, 50);

  console.log("shared rate limiter: store injection and fallback");
  // With a working shared store the limit is global.
  _setStoreForTests(new MemoryCounterStore());
  const a1 = await checkRateLimit("inv:1", 2, 60_000);
  const a2 = await checkRateLimit("inv:1", 2, 60_000);
  const a3 = await checkRateLimit("inv:1", 2, 60_000);
  eq("injected store enforces limit", `${a1.allowed},${a2.allowed},${a3.allowed}`, "true,true,false");

  // A store that throws must fail safe to the local limiter (still limiting).
  _setStoreForTests({
    hit: async () => {
      throw new Error("store down");
    },
  });
  const b1 = await checkRateLimit("fallback:1", 2, 60_000);
  const b2 = await checkRateLimit("fallback:1", 2, 60_000);
  const b3 = await checkRateLimit("fallback:1", 2, 60_000);
  eq("fallback still enforces a limit", `${b1.allowed},${b2.allowed},${b3.allowed}`, "true,true,false");

  // ---- fixed-window expiry -------------------------------------------------
  console.log("shared rate limiter: counter expiration");
  const exp = new MemoryCounterStore();
  const t0 = 1_000_000;
  const e1 = await exp.hit("exp:1", 1000, t0);
  const e2 = await exp.hit("exp:1", 1000, t0 + 10);
  const e3 = await exp.hit("exp:1", 1000, t0 + 20);
  eq("hits inside one window accumulate", `${e1.count},${e2.count},${e3.count}`, "1,2,3");
  const e4 = await exp.hit("exp:1", 1000, t0 + 1001);
  eq("counter resets after the window ends", e4.count, 1);
  eq("expired window gets a fresh reset time", e4.resetAt, t0 + 1001 + 1000);

  _setStoreForTests(new MemoryCounterStore());
  const w1 = await checkRateLimit("win:1", 2, 1000, 5_000);
  const w2 = await checkRateLimit("win:1", 2, 1000, 5_100);
  const w3 = await checkRateLimit("win:1", 2, 1000, 5_200);
  const w4 = await checkRateLimit("win:1", 2, 1000, 6_100);
  eq("limit enforced inside the window", `${w1.allowed},${w2.allowed},${w3.allowed}`, "true,true,false");
  eq("a fresh window allows again", w4.allowed, true);
  check("a denied decision carries a positive retry-after", w3.retryAfterSec >= 1);

  // ---- recovery after the store comes back ---------------------------------
  console.log("shared rate limiter: recovery after the shared store returns");
  let calls = 0;
  const backing = new MemoryCounterStore();
  const flaky: CounterStore = {
    hit: async (key, windowMs, now) => {
      calls += 1;
      if (calls === 1) throw new Error("transient store error");
      return backing.hit(key, windowMs, now);
    },
  };
  _setStoreForTests(flaky);
  const r1 = await checkRateLimit("rec:1", 2, 60_000);
  const r2 = await checkRateLimit("rec:1", 2, 60_000);
  const r3 = await checkRateLimit("rec:1", 2, 60_000);
  const r4 = await checkRateLimit("rec:1", 2, 60_000);
  eq(
    "a transient store failure does not disable the shared limiter",
    `${r1.allowed},${r2.allowed},${r3.allowed},${r4.allowed}`,
    "true,true,true,false",
  );
  eq("subsequent hits are served by the shared store again", calls, 4);

  // ---- fallback scope is deliberately a known limitation -------------------
  console.log("shared rate limiter: fallback scope limitation");
  _setStoreForTests({
    hit: async () => {
      throw new Error("down");
    },
  });
  const f1 = await checkRateLimit("scope:1", 1, 60_000);
  const f2 = await checkRateLimit("scope:1", 1, 60_000);
  eq("fallback enforces the local per-process limit", `${f1.allowed},${f2.allowed}`, "true,false");
  check("fallback deny carries a positive retry-after", f2.retryAfterSec >= 1);
  // A peer instance with a fresh shared store has never seen these fallback
  // hits, so it allows the same key. This documents the real limitation: the
  // fallback is safe (never opens the limit) but is not cluster-wide.
  _setStoreForTests(new MemoryCounterStore());
  const peer = await checkRateLimit("scope:1", 1, 60_000);
  eq("fallback state is not shared cluster-wide (known limitation)", peer.allowed, true);

  // ---- structured-log emission and redaction -------------------------------
  console.log("structured log emission and deep redaction");
  const ci = sanitize({ Password: "x", API_KEY: "y", Authorization: "Bearer z", SessionId: "s" });
  eq("uppercase Password redacted", ci.Password, "[redacted]");
  eq("uppercase API_KEY redacted", ci.API_KEY, "[redacted]");
  eq("Authorization redacted", ci.Authorization, "[redacted]");
  eq("CamelCase SessionId redacted", ci.SessionId, "[redacted]");
  const arr = sanitize({ items: [{ token: "t", id: 1 }, { note: "ok" }] });
  const items = arr.items as Array<Record<string, unknown>>;
  eq("a secret inside an array object is redacted", items[0].token, "[redacted]");
  eq("a safe value inside an array object is kept", items[1].note, "ok");

  // Credential + PII classes added in Round 5.
  const extra = sanitize({
    otp: "123456",
    oneTimeCode: "ABCD",
    seed: "seed material",
    credential: "cred",
    bearer: "xyz",
    signature: "sig",
    csrfToken: "csrf",
    captchaToken: "cap",
    cardNumber: "4242424242424242",
    cvv: "123",
    iban: "GB00TEST",
    ssn: "000-00-0000",
    passport: "P1234567",
    phone: "+10000000000",
    dateOfBirth: "1990-01-01",
    email: "person@example.test",
    addressLine1: "1 Test Street",
    order_reference: "ORD-1",
    duration_ms: 42,
  });
  for (const key of [
    "otp",
    "oneTimeCode",
    "seed",
    "credential",
    "bearer",
    "signature",
    "csrfToken",
    "captchaToken",
    "cardNumber",
    "cvv",
    "iban",
    "ssn",
    "passport",
    "phone",
    "dateOfBirth",
    "email",
    "addressLine1",
  ]) {
    eq(`${key} redacted`, extra[key], "[redacted]");
  }
  eq("a non-sensitive reference is kept", extra.order_reference, "ORD-1");
  eq("a numeric duration is kept", extra.duration_ms, 42);

  // A mnemonic or private key embedded in free-form text is not a key we can
  // match by name; assert the documented boundary instead: values are truncated
  // and named secret fields are always redacted.
  const blob = sanitize({ note: "x".repeat(1000) });
  check("an oversized free-form value is truncated to 300 chars + ellipsis", String(blob.note).length <= 304);

  const captured: { stream: string; text: string }[] = [];
  const realLog = console.log;
  const realWarn = console.warn;
  const realErr = console.error;
  console.log = ((...a: unknown[]) => void captured.push({ stream: "log", text: String(a[0]) })) as typeof console.log;
  console.warn = ((...a: unknown[]) => void captured.push({ stream: "warn", text: String(a[0]) })) as typeof console.warn;
  console.error = ((...a: unknown[]) => void captured.push({ stream: "error", text: String(a[0]) })) as typeof console.error;
  try {
    logEvent("info", "auth.login.success", { request_id: "req_1", password: "hunter2", email: "a@b.co" });
    logEvent("error", "auth.login.failure", { request_id: "req_2", reason: "bad_credentials" });
  } finally {
    console.log = realLog;
    console.warn = realWarn;
    console.error = realErr;
  }
  eq("two log lines emitted", captured.length, 2);
  let line1: Record<string, unknown> = {};
  let line2: Record<string, unknown> = {};
  try {
    line1 = JSON.parse(captured[0].text);
  } catch {
    /* leave empty */
  }
  try {
    line2 = JSON.parse(captured[1].text);
  } catch {
    /* leave empty */
  }
  eq("info line is valid JSON", line1.level, "info");
  eq("info line names the event", line1.event, "auth.login.success");
  eq("info line keeps the correlation id", line1.request_id, "req_1");
  eq("info line redacts the password field", line1.password, "[redacted]");
  check("the raw password never appears in the emitted line", !captured[0].text.includes("hunter2"));
  check("the raw password never appears on any stream", !captured.some((c) => c.text.includes("hunter2")));
  eq("error lines go to the error stream", captured[1].stream, "error");
  eq("error line is classified as error", line2.level, "error");

  const shortId = requestIdFrom(new Request("https://x/", { headers: { "x-request-id": "abc" } }));
  check("a too-short inbound id is not trusted", shortId !== "abc");
  const longId = requestIdFrom(new Request("https://x/", { headers: { "x-request-id": "z".repeat(200) } }));
  check("an oversized inbound id is not trusted", longId !== "z".repeat(200) && longId.length <= 128);

  // ---- error-tracker adapter seam -----------------------------------------
  console.log("error tracker adapter seam");
  const { setErrorSink, hasErrorSink, captureError } = await import("../src/lib/error-tracker");
  eq("no real sink is installed by default", hasErrorSink(), false);
  const forwarded: Array<{ message: string; name: string; requestId?: string; context: Record<string, unknown> }> = [];
  setErrorSink({
    capture(event) {
      forwarded.push(event);
    },
  });
  eq("installing a sink flips hasErrorSink", hasErrorSink(), true);
  captureError(new TypeError("boom"), { request_id: "req_err", password: "hunter2", email: "a@b.co" });
  eq("the sink receives exactly one event", forwarded.length, 1);
  eq("the error name is preserved", forwarded[0].name, "TypeError");
  eq("the sanitized context keeps request_id", forwarded[0].requestId, "req_err");
  eq("the sink context redacts the password", forwarded[0].context.password, "[redacted]");
  eq("the sink context redacts the email", forwarded[0].context.email, "[redacted]");
  check("the raw password never reaches the sink", !JSON.stringify(forwarded[0]).includes("hunter2"));

  // A throwing sink must not break the caller.
  setErrorSink({
    capture() {
      throw new Error("sink exploded");
    },
  });
  let captureThrew = false;
  try {
    captureError(new Error("x"));
  } catch {
    captureThrew = true;
  }
  check("captureError never throws even when the sink does", !captureThrew);

  setErrorSink(null);
  eq("clearing the sink restores the no-op default", hasErrorSink(), false);

  // ---- error-tracker Sentry sink (D1) -------------------------------------
  console.log("error tracker Sentry sink");
  const et = await import("../src/lib/error-tracker");

  eq("dsn parse rejects empty", et.parseSentryDsn(""), null);
  eq("dsn parse rejects a non-url", et.parseSentryDsn("not a dsn"), null);
  const dsn = et.parseSentryDsn("https://pubkey123@o1.ingest.sentry.io/4567");
  check("dsn parse extracts the project id", dsn?.projectId === "4567");
  check("dsn parse extracts the public key", dsn?.publicKey === "pubkey123");
  check("dsn parse keeps the host", dsn?.host === "o1.ingest.sentry.io");

  et._resetErrorTrackingForTests();
  eq("no dsn installs nothing", et.installErrorTracking({}).enabled, false);
  eq("no dsn leaves hasErrorSink false", et.hasErrorSink(), false);

  et._resetErrorTrackingForTests();
  const killed = et.installErrorTracking({
    ERROR_TRACKING_DSN: "https://k@h.io/1",
    ERROR_TRACKING_ENABLED: "false",
  });
  eq("kill switch disables tracking", killed.enabled, false);
  eq("kill switch keeps hasErrorSink false", et.hasErrorSink(), false);

  et._resetErrorTrackingForTests();
  const sent: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init: unknown) => {
    sent.push({ url: String(url), init: init as { headers: Record<string, string>; body: string } });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  const installed = et.installErrorTracking({
    ERROR_TRACKING_DSN: "https://pubkey123@o1.ingest.sentry.io/4567",
    ERROR_TRACKING_ENVIRONMENT: "test",
    ERROR_TRACKING_RELEASE: "v9",
  });
  eq("a valid dsn installs a real sink", installed.enabled, true);
  eq("installed sink flips hasErrorSink", et.hasErrorSink(), true);

  let waited: Promise<unknown> | null = null;
  et.captureError(
    new Error("boom user a@b.co token " + "a".repeat(40)),
    { request_id: "req_sentry", password: "hunter2" },
    {
      waitUntil: (p) => {
        waited = p;
      },
    },
  );
  await (waited ?? Promise.resolve());
  await new Promise((resolve) => setTimeout(resolve, 0));

  eq("sink posts exactly one event", sent.length, 1);
  check("sink posts to the Store endpoint", sent[0].url === "https://o1.ingest.sentry.io/api/4567/store/");
  check(
    "sink sends the Sentry auth header",
    sent[0].init.headers["x-sentry-auth"].includes("sentry_key=pubkey123"),
  );
  const payload = JSON.parse(sent[0].init.body);
  eq("event carries the request id tag", payload.tags.request_id, "req_sentry");
  eq("event redacts the password in extra", payload.extra.password, "[redacted]");
  check(
    "event masks the email in the message",
    payload.message.formatted.includes("[redacted-email]") && !payload.message.formatted.includes("a@b.co"),
  );
  check("event never leaks the raw password", !JSON.stringify(payload).includes("hunter2"));
  eq("event is tagged with the release", payload.release, "v9");
  eq("event is tagged with the environment", payload.environment, "test");

  // ---- sanitized stack traces ----
  const frames = et.parseStackFrames(
    [
      "Error: boom a@b.co",
      "    at inner (/abs/path/app/.open-next/server-functions/default/.next/server/chunks/1.js:10:5)",
      "    at outer (/abs/path/app/node_modules/thing/index.js:22:7)",
    ].join("\n"),
  );
  eq("stack parser drops the message header", frames.length, 2);
  eq(
    "stack parser strips the absolute build path",
    frames[0].filename,
    ".open-next/server-functions/default/.next/server/chunks/1.js",
  );
  eq("stack parser keeps the function name", frames[0].function, "inner");
  eq("stack parser keeps line and column", `${frames[0].lineno}:${frames[0].colno}`, "10:5");
  eq("stack parser keeps node_modules paths relative", frames[1].filename, "node_modules/thing/index.js");

  const scrubbedFrame = et.parseStackFrames("    at leak (/x/a@b.co/y.js:1:2)");
  check(
    "stack frames redact emails",
    scrubbedFrame[0].filename.includes("[redacted-email]") &&
      !JSON.stringify(scrubbedFrame).includes("a@b.co"),
  );

  const winFrame = et.parseStackFrames(
    "    at win (C:\\app\\cryptopay\\.open-next\\server-functions\\default\\handler.js:5:9)",
  );
  eq(
    "stack parser handles windows paths",
    winFrame[0].filename,
    ".open-next/server-functions/default/handler.js",
  );

  const crafted = new Error("boom");
  crafted.stack = [
    "Error: boom",
    "    at inner (/abs/app/.open-next/server-functions/default/.next/server/chunks/1.js:10:5)",
    "    at outer (/abs/app/node_modules/thing/index.js:22:7)",
  ].join("\n");
  sent.length = 0;
  let waited2: Promise<unknown> | null = null;
  et.captureError(crafted, { request_id: "req_stack" }, {
    waitUntil: (p) => {
      waited2 = p;
    },
  });
  await (waited2 ?? Promise.resolve());
  await new Promise((resolve) => setTimeout(resolve, 0));
  const payload2 = JSON.parse(sent[0].init.body);
  const sentFrames = payload2.exception.values[0].stacktrace.frames;
  eq("payload carries both stack frames", sentFrames.length, 2);
  eq("payload frames are oldest-first (inner last)", sentFrames[sentFrames.length - 1].function, "inner");
  eq("payload frames keep the line number", sentFrames[sentFrames.length - 1].lineno, 10);
  eq("payload marks node_modules frames as not in_app", sentFrames[0].in_app, false);

  globalThis.fetch = (async () => {
    throw new Error("network down");
  }) as typeof fetch;
  let sinkThrew = false;
  try {
    et.captureError(new Error("y"));
  } catch {
    sinkThrew = true;
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  check("sink swallows network failures", !sinkThrew);

  globalThis.fetch = originalFetch;
  et._resetErrorTrackingForTests();
  eq("reset restores the no-op sink", et.hasErrorSink(), false);

  _resetSharedStoreForTests();

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
