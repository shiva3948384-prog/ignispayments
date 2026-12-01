// AUDIT — Round 3 webhook replay protection (pure, hermetic).
//
//   npx tsx scripts/audit/webhook-replay.ts
//
// Exercises src/lib/webhooks/replayProtection.ts: HMAC verification (SHA-256
// and SHA-512), signed-timestamp freshness, constant-time comparison, atomic
// replay claim, merchant ownership, and log redaction. No network.

import {
  DEFAULT_TOLERANCE_SECONDS,
  checkTimestampFreshness,
  hmacHex,
  ingestWebhook,
  normaliseHex,
  redactForLog,
  sha256Hex,
  timingSafeEqualHex,
  verifyWebhookSignature,
  type ReplayStore,
} from "../../src/lib/webhooks/replayProtection";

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
  check(label, got === want, `got ${String(got)} want ${String(want)}`);
}

const SECRET = "whsec_round3_synthetic";
const NOW = 1_760_000_000;
const BODY = JSON.stringify({
  id: "evt_1",
  event: "payment.confirmed",
  created: NOW,
  data: { paymentId: "p_1", merchantId: "m_1", status: "confirmed", amount: "10.00" },
});

function memoryStore(): ReplayStore & { seen: Set<string> } {
  const seen = new Set<string>();
  return {
    seen,
    async claim(merchantId, eventId) {
      const key = `${merchantId}:${eventId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  };
}

async function main(): Promise<void> {
  console.log("\n==== digest primitives ====");
  eq(
    "SHA-256 known vector",
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  eq(
    "HMAC-SHA256 known vector",
    await hmacHex("key", "The quick brown fox jumps over the lazy dog", "SHA-256"),
    "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
  );
  const h512 = await hmacHex(SECRET, "message", "SHA-512");
  eq("HMAC-SHA512 is 128 hex chars", h512.length, 128);
  check("SHA-256 and SHA-512 differ", h512 !== (await hmacHex(SECRET, "message", "SHA-256")));

  console.log("\n==== constant-time comparison ====");
  check("equal digests match", timingSafeEqualHex("aabb", "aabb"));
  check("different digests do not match", !timingSafeEqualHex("aabb", "aabc"));
  check("different lengths do not match", !timingSafeEqualHex("aabb", "aabbcc"));
  check("prefix is normalised", timingSafeEqualHex("sha256=AABB", "aabb"));
  eq("normaliseHex strips prefix/space", normaliseHex("  SHA512=ABCD  "), "abcd");

  console.log("\n==== timestamp freshness ====");
  check("current timestamp accepted", checkTimestampFreshness(NOW, NOW).ok);
  check(
    "timestamp inside tolerance accepted",
    checkTimestampFreshness(NOW - DEFAULT_TOLERANCE_SECONDS + 1, NOW).ok,
  );
  eq(
    "stale timestamp rejected",
    checkTimestampFreshness(NOW - DEFAULT_TOLERANCE_SECONDS - 1, NOW).reason,
    "STALE_TIMESTAMP",
  );
  eq(
    "future timestamp rejected",
    checkTimestampFreshness(NOW + DEFAULT_TOLERANCE_SECONDS + 1, NOW).reason,
    "FUTURE_TIMESTAMP",
  );
  eq("missing timestamp rejected", checkTimestampFreshness(undefined, NOW).reason, "MISSING_TIMESTAMP");
  eq("non-integer timestamp rejected", checkTimestampFreshness("1.5", NOW).reason, "INVALID_TIMESTAMP");
  eq("empty timestamp rejected", checkTimestampFreshness("  ", NOW).reason, "MISSING_TIMESTAMP");
  check(
    "tolerance zero accepts exactly now",
    checkTimestampFreshness(NOW, NOW, 0).ok,
  );

  console.log("\n==== signature verification ====");
  const sig = await hmacHex(SECRET, `${NOW}.${BODY}`, "SHA-512");
  const good = await verifyWebhookSignature({
    secret: SECRET,
    rawBody: BODY,
    signature: sig,
    timestamp: NOW,
    nowSeconds: NOW,
  });
  check("valid timestamp-bound signature accepted", good.ok, good.reason);
  eq("payload hash is a 64-hex digest", /^[0-9a-f]{64}$/.test(good.payloadHash), true);

  const tampered = await verifyWebhookSignature({
    secret: SECRET,
    rawBody: BODY.replace("10.00", "999.00"),
    signature: sig,
    timestamp: NOW,
    nowSeconds: NOW,
  });
  eq("tampered body rejected", tampered.reason, "SIGNATURE_MISMATCH");

  const stale = await verifyWebhookSignature({
    secret: SECRET,
    rawBody: BODY,
    signature: sig,
    timestamp: NOW - 10_000,
    nowSeconds: NOW,
  });
  eq("stale signature rejected before HMAC", stale.reason, "STALE_TIMESTAMP");

  const missing = await verifyWebhookSignature({
    secret: SECRET,
    rawBody: BODY,
    signature: undefined,
    timestamp: NOW,
    nowSeconds: NOW,
  });
  eq("missing signature rejected", missing.reason, "MISSING_SIGNATURE");

  const sig256 = await hmacHex(SECRET, `${NOW}.${BODY}`, "SHA-256");
  check(
    "SHA-256 accepted when explicitly configured",
    (await verifyWebhookSignature({
      secret: SECRET,
      rawBody: BODY,
      signature: sig256,
      timestamp: NOW,
      nowSeconds: NOW,
      algorithm: "SHA-256",
    })).ok,
  );
  eq(
    "SHA-256 does not verify as SHA-512",
    (await verifyWebhookSignature({
      secret: SECRET,
      rawBody: BODY,
      signature: sig256,
      timestamp: NOW,
      nowSeconds: NOW,
    })).reason,
    "SIGNATURE_MISMATCH",
  );

  const legacySig = await hmacHex(SECRET, BODY, "SHA-512");
  check(
    "legacy raw-body scope still supported",
    (await verifyWebhookSignature({
      secret: SECRET,
      rawBody: BODY,
      signature: legacySig,
      timestamp: NOW,
      nowSeconds: NOW,
      scope: "body",
    })).ok,
  );

  console.log("\n==== full ingest pipeline ====");
  const store = memoryStore();
  const base = {
    expectedMerchantId: "m_1",
    merchantId: "m_1",
    eventId: "evt_1",
    eventType: "payment.confirmed",
    timestamp: NOW,
    rawBody: BODY,
    signature: sig,
    secret: SECRET,
  };
  const first = await ingestWebhook(base, { store, nowSeconds: () => NOW });
  eq("first delivery accepted", first.status, "accepted");

  const replay = await ingestWebhook(base, { store, nowSeconds: () => NOW });
  eq("second delivery is a duplicate", replay.status, "duplicate");

  const foreign = await ingestWebhook(
    { ...base, eventId: "evt_2", merchantId: "m_2", expectedMerchantId: "m_1" },
    { store, nowSeconds: () => NOW },
  );
  eq("merchant mismatch forbidden", foreign.status, "forbidden");

  const badJson = await ingestWebhook(
    { ...base, eventId: "evt_3", rawBody: "{not-json" },
    { store, nowSeconds: () => NOW },
  );
  eq("invalid JSON rejected", badJson.status, "invalid_payload");

  const staleIngest = await ingestWebhook(
    { ...base, eventId: "evt_4", timestamp: NOW - 10_000 },
    { store, nowSeconds: () => NOW },
  );
  eq("stale delivery rejected", staleIngest.status, "stale");

  const futureIngest = await ingestWebhook(
    { ...base, eventId: "evt_5", timestamp: NOW + 10_000 },
    { store, nowSeconds: () => NOW },
  );
  eq("future delivery rejected", futureIngest.status, "future");

  const unknown = await ingestWebhook(
    { ...base, eventId: "evt_6", merchantId: "ghost", expectedMerchantId: "ghost", secret: undefined },
    { store, nowSeconds: () => NOW, secretFor: () => null },
  );
  eq("unknown merchant forbidden", unknown.status, "forbidden");
  eq("replay store holds exactly the one accepted event", store.seen.size, 1);

  console.log("\n==== log redaction ====");
  const payload = {
    event: "payment.confirmed",
    signature: "deadbeef",
    merchant: { id: "m_1", ipHash: "abc123", email: "merchant@example.test" },
    nested: { api_key: "secret-key", token: "tok_live", note: "x".repeat(600) },
    amounts: [1, 2, 3],
  };
  const redacted = redactForLog(payload) as Record<string, unknown>;
  const text = JSON.stringify(redacted);
  eq("top-level signature redacted", redacted.signature, "[REDACTED]");
  const merchant = redacted.merchant as Record<string, unknown>;
  eq("ipHash redacted", merchant.ipHash, "[REDACTED]");
  eq("merchant email retained", merchant.email, "merchant@example.test");
  const nested = redacted.nested as Record<string, unknown>;
  eq("api key redacted", nested.api_key, "[REDACTED]");
  eq("token redacted", nested.token, "[REDACTED]");
  check("long strings truncated", String(nested.note).endsWith("[TRUNCATED]"));
  check("no secret reaches the log string", !text.includes("secret-key") && !text.includes("tok_live"));
  check("non-sensitive arrays preserved", Array.isArray(redacted.amounts));

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("FATAL", err);
  process.exit(1);
});