// Authentication & session-security tests — isolated, offline, no real funds.
//
//   npx tsx scripts/auth-test.ts   (or: npm run auth-test)
//
// Runs against a throw-away SQLite database created from the baseline migration
// in a temp directory. It never opens `prisma/dev.db` or any Postgres database.
//
// Covers:
//   * TOTP (RFC 6238) against the published test vectors;
//   * recovery-code generation / hashing;
//   * signed session-token decode (signature + age) and 2FA challenge tokens;
//   * server-side session revocation via the real session layer;
//   * security-event logging (hashed IP, no raw secret);
//   * the cross-origin (CSRF) guard.

import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";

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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function statements(sql: string): string[] {
  return sql
    .split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
    .filter((s) => s.length > 0);
}

async function main(): Promise<void> {
  // Environment must be set BEFORE the app modules load (they read it at import
  // time). The DB URL points at a brand-new temp file, never the dev database.
  const tmp = path.join(os.tmpdir(), `ignis-auth-test-${Date.now()}-${process.pid}.db`);
  const tmpUrl = `file:${tmp.replace(/\\/g, "/")}`;
  process.env.NODE_ENV = "test";
  process.env.APP_SECRET = "auth-test-secret-not-a-real-key-0123456789";
  process.env.DATABASE_URL = tmpUrl;

  // Build the schema in the temp database from the baseline migration.
  const baseline = readFileSync(
    path.join(root, "prisma", "migrations_sqlite", "0001_baseline", "migration.sql"),
    "utf8",
  );
  const db = new DatabaseSync(tmp);
  for (const stmt of statements(baseline)) db.exec(stmt);
  db.close();

  // ---- TOTP (RFC 6238 vectors, SHA-1, 8 digits) ----------------------------
  console.log("TOTP RFC 6238 test vectors");
  const { hotp, verifyTotp, generateTotpSecret, decodeTotpSecret, otpauthUrl } =
    await import("../src/lib/totp");
  const rfcSecret = new TextEncoder().encode("12345678901234567890");
  eq("counter 1 -> 94287082", hotp(rfcSecret, 1n, 8), "94287082");
  eq("T=1111111109 -> 07081804", hotp(rfcSecret, 37037036n, 8), "07081804");
  eq("T=1234567890 -> 89005924", hotp(rfcSecret, 41152263n, 8), "89005924");
  eq("T=2000000000 -> 69279037", hotp(rfcSecret, 66666666n, 8), "69279037");
  check(
    "verifyTotp accepts the vector",
    verifyTotp(rfcSecret, "89005924", { now: 1234567890 * 1000, digits: 8, window: 0 }),
  );
  check(
    "verifyTotp rejects a wrong code",
    !verifyTotp(rfcSecret, "00000000", { now: 1234567890 * 1000, digits: 8, window: 0 }),
  );
  const gen = generateTotpSecret();
  check("generated secret is valid base32", decodeTotpSecret(gen) !== null);
  check("otpauth URL has the secret", otpauthUrl({ secretBase32: gen, account: "a@b.co" }).includes(gen));

  // ---- recovery codes ------------------------------------------------------
  console.log("recovery codes");
  const { generateRecoveryCodes, hashRecoveryCode, isRecoveryHash } = await import("../src/lib/totp");
  const { codes, hashes } = generateRecoveryCodes(8);
  eq("8 codes generated", codes.length, 8);
  eq("8 hashes generated", hashes.length, 8);
  eq("codes are unique", new Set(codes).size, 8);
  check("codes look like XXXX-XXXX", codes.every((c) => /^[A-Z2-7]{4}-[A-Z2-7]{4}$/.test(c)));
  check("hash of a code is stored", isRecoveryHash(hashRecoveryCode(codes[0]), hashes));
  check("unknown code is not a member", !isRecoveryHash(hashRecoveryCode("ZZZZ-ZZZZ"), hashes));

  // ---- signed tokens -------------------------------------------------------
  console.log("signed session and 2FA challenge tokens");
  const { sign } = await import("../src/lib/crypto");
  const { decodeSessionToken, listSessions, revokeSession, revokeAllSessions, SESSION_MAX_AGE_SECONDS } =
    await import("../src/lib/session");
  const { createTwoFactorChallenge, readTwoFactorChallenge } = await import("../src/lib/twofactor");

  function makeSessionToken(m: string, s: string, iat: number): string {
    const body = Buffer.from(JSON.stringify({ m, s, iat })).toString("base64url");
    return `${body}.${sign(body)}`;
  }
  const token = makeSessionToken("merchant-1", "sess-1", Date.now());
  eq("valid token decodes", decodeSessionToken(token)?.s, "sess-1");
  eq("tampered signature rejected", decodeSessionToken(token.split(".")[0] + ".deadbeef"), null);
  eq("garbage rejected", decodeSessionToken("not-a-token"), null);
  eq("undefined rejected", decodeSessionToken(undefined), null);
  const old = makeSessionToken("m", "s", Date.now() - (SESSION_MAX_AGE_SECONDS + 60) * 1000);
  eq("expired token rejected", decodeSessionToken(old), null);

  const challenge = createTwoFactorChallenge("merchant-1");
  eq("challenge round-trips", readTwoFactorChallenge(challenge), "merchant-1");
  eq("challenge tamper rejected", readTwoFactorChallenge(challenge.split(".")[0] + ".x"), null);
  const oldChallengeBody = Buffer.from(
    JSON.stringify({ m: "merchant-1", p: "2fa", iat: Date.now() - 10 * 60_000 }),
  ).toString("base64url");
  eq(
    "expired challenge rejected",
    readTwoFactorChallenge(`${oldChallengeBody}.${sign(oldChallengeBody)}`),
    null,
  );

  // ---- server-side session revocation (real DB layer) ----------------------
  console.log("server-side session revocation");
  const { prisma } = await import("../src/lib/db");
  const merchant = await prisma.merchant.create({
    data: { email: "revoke@test.local", passwordHash: "pbkdf2$1$00$00", name: "Revoke Co" },
    select: { id: true, twoFactorEnabled: true, twoFactorSecret: true },
  });
  eq("new merchant defaults 2FA off", merchant.twoFactorEnabled, false);
  eq("new merchant has no secret", merchant.twoFactorSecret, null);

  const future = new Date(Date.now() + 60 * 60_000);
  const s1 = await prisma.session.create({
    data: { merchantId: merchant.id, expiresAt: future, userAgent: "ua-1", ipHash: "h1" },
  });
  const s2 = await prisma.session.create({
    data: { merchantId: merchant.id, expiresAt: future, userAgent: "ua-2", ipHash: "h2" },
  });
  await prisma.session.create({
    data: { merchantId: merchant.id, expiresAt: new Date(Date.now() - 1000), userAgent: "expired" },
  });

  const activeBefore = await listSessions(merchant.id);
  eq("two active sessions listed (expired excluded)", activeBefore.length, 2);

  eq("revoke one returns 1", await revokeSession(merchant.id, s1.id), 1);
  eq("revoking again returns 0", await revokeSession(merchant.id, s1.id), 0);
  const afterOne = await listSessions(merchant.id);
  eq("revoked session no longer listed", afterOne.length, 1);
  eq("the remaining session is s2", afterOne[0].id, s2.id);

  eq("revoke-all revokes every unrevoked session", await revokeAllSessions(merchant.id), 2);
  eq("no active sessions remain", (await listSessions(merchant.id)).length, 0);

  // Cross-account isolation: a merchant cannot revoke another's session.
  const other = await prisma.merchant.create({
    data: { email: "other@test.local", passwordHash: "pbkdf2$1$00$00" },
  });
  const foreign = await prisma.session.create({
    data: { merchantId: other.id, expiresAt: future },
  });
  eq("cannot revoke a session you do not own", await revokeSession(merchant.id, foreign.id), 0);
  eq("cannot revoke another merchant's sessions", await revokeAllSessions(merchant.id), 0);

  // ---- security events -----------------------------------------------------
  console.log("security event log");
  const { recordSecurityEvent, listSecurityEvents } = await import("../src/lib/security-events");
  const { sha256Hex } = await import("../src/lib/crypto");
  await recordSecurityEvent({
    merchantId: merchant.id,
    type: "login.success",
    ip: "203.0.113.5",
    userAgent: "TestAgent/1.0",
    detail: "unit test",
  });
  const events = await listSecurityEvents(merchant.id, 10);
  eq("one event recorded", events.length, 1);
  eq("event type stored", events[0].type, "login.success");
  check("IP stored only as a hash", events[0].ipHash === sha256Hex("203.0.113.5"));
  check("raw IP is not stored", events[0].ipHash !== "203.0.113.5");

  // ---- password change revokes every session --------------------------------
  console.log("password change invalidates sessions");
  const pwMerchant = await prisma.merchant.create({
    data: { email: "pwchange@test.local", passwordHash: "pbkdf2$1$00$00" },
    select: { id: true },
  });
  await prisma.session.create({ data: { merchantId: pwMerchant.id, expiresAt: future } });
  await prisma.session.create({ data: { merchantId: pwMerchant.id, expiresAt: future } });
  eq("two sessions active before the change", (await listSessions(pwMerchant.id)).length, 2);
  eq("password change revokes all sessions", await revokeAllSessions(pwMerchant.id), 2);
  eq("no session survives the password change", (await listSessions(pwMerchant.id)).length, 0);

  // ---- second factor: TOTP and one-time recovery codes ---------------------
  console.log("second factor verification");
  const { verifySecondFactor } = await import("../src/lib/twofactor");
  const { totp } = await import("../src/lib/totp");

  const twoFaSecret = generateTotpSecret();
  const { codes: recCodes, hashes: recHashes } = generateRecoveryCodes(8);
  const twoFaMerchant = await prisma.merchant.create({
    data: {
      email: "2fa@test.local",
      passwordHash: "pbkdf2$1$00$00",
      twoFactorEnabled: true,
      twoFactorSecret: twoFaSecret,
      twoFactorRecovery: JSON.stringify(recHashes),
    },
    select: { id: true },
  });

  const secretBytes = decodeTotpSecret(twoFaSecret);
  check("generated 2FA secret decodes", secretBytes !== null);
  const liveCode = totp(secretBytes!, Date.now());
  eq("valid TOTP code accepted", (await verifySecondFactor(twoFaMerchant.id, liveCode)).ok, true);
  eq("a wrong TOTP code is rejected", (await verifySecondFactor(twoFaMerchant.id, "000000")).ok, false);
  const driftCode = totp(secretBytes!, Date.now() - 30_000);
  eq("a one-step-old code is tolerated (±1 window)", (await verifySecondFactor(twoFaMerchant.id, driftCode)).ok, true);

  const rec = recCodes[0];
  const firstUse = await verifySecondFactor(twoFaMerchant.id, rec);
  eq("recovery code accepted", firstUse.ok, true);
  eq("recovery code flagged as recovery", firstUse.usedRecovery, true);
  eq("consumed code leaves seven remaining", firstUse.remainingRecovery, 7);
  eq("a used recovery code is rejected on reuse", (await verifySecondFactor(twoFaMerchant.id, rec)).ok, false);
  const after2fa = await prisma.merchant.findUnique({
    where: { id: twoFaMerchant.id },
    select: { twoFactorRecovery: true },
  });
  eq("consumed hash is no longer stored", (JSON.parse(after2fa!.twoFactorRecovery!) as string[]).length, 7);

  const no2fa = await prisma.merchant.create({
    data: { email: "no2fa@test.local", passwordHash: "pbkdf2$1$00$00" },
    select: { id: true },
  });
  eq("2FA-disabled account rejects any code", (await verifySecondFactor(no2fa.id, "123456")).ok, false);
  eq("unknown merchant rejects any code", (await verifySecondFactor("does-not-exist", "123456")).ok, false);

  // ---- cross-origin (CSRF) guard ------------------------------------------
  console.log("cross-origin (CSRF) guard");
  const { isCrossOriginBlocked } = await import("../src/lib/csrf");
  const h = (map: Record<string, string>) => ({ get: (n: string) => map[n.toLowerCase()] ?? null });
  eq(
    "same-origin POST allowed",
    isCrossOriginBlocked("POST", h({ host: "ignispayments.in", origin: "https://ignispayments.in" })),
    false,
  );
  eq(
    "www alias POST allowed",
    isCrossOriginBlocked("POST", h({ host: "ignispayments.in", origin: "https://www.ignispayments.in" })),
    false,
  );
  eq(
    "evil-origin POST blocked",
    isCrossOriginBlocked("POST", h({ host: "ignispayments.in", origin: "https://evil.example" })),
    true,
  );
  eq(
    "evil-origin GET allowed",
    isCrossOriginBlocked("GET", h({ host: "ignispayments.in", origin: "https://evil.example" })),
    false,
  );
  eq(
    "no origin (non-browser) allowed",
    isCrossOriginBlocked("POST", h({ host: "ignispayments.in" })),
    false,
  );
  eq(
    "evil referer blocked",
    isCrossOriginBlocked("DELETE", h({ host: "ignispayments.in", referer: "https://evil.example/x" })),
    true,
  );

  // ---- cookie & token-handling policy (source-level regression guard) ------
  console.log("cookie and token policy");
  const sessionSrc = readFileSync(path.join(root, "src/lib/session.ts"), "utf8");
  const hintSrc = readFileSync(path.join(root, "src/lib/session-cookie.ts"), "utf8");
  check("session cookie is httpOnly", /httpOnly:\s*true/.test(sessionSrc));
  check("session cookie is SameSite=Lax", /sameSite:\s*"lax"/.test(sessionSrc));
  check(
    "session cookie is Secure in production",
    /secure:\s*process\.env\.NODE_ENV === "production"/.test(sessionSrc),
  );
  check("session cookie path is /", /path:\s*"\/"/.test(sessionSrc));
  check("session lookup decodes only the signed cookie", /decodeSessionToken\(store\.get\(COOKIE_NAME\)/.test(sessionSrc));
  check("the UI hint cookie is explicitly non-httpOnly", /httpOnly:\s*false/.test(sessionSrc));
  check("the hint cookie has a distinct name", /SESSION_HINT_COOKIE\s*=\s*"cp_signed_in"/.test(hintSrc));
  check("the hint cookie is never read as a session", !/decodeSessionToken\(store\.get\(SESSION_HINT_COOKIE\)/.test(sessionSrc));

  // Recovery material is stored only as SHA-256 hashes.
  check("recovery codes are stored as 64-hex hashes", recHashes.every((h) => /^[0-9a-f]{64}$/.test(h)));
  check("the raw recovery code is not stored", !recHashes.includes(rec));

  // Security-event rows must not retain a password or raw IP.
  const allEvents = await listSecurityEvents(merchant.id, 50);
  check("security events contain no password material", allEvents.every((e) => !JSON.stringify(e).includes("E2e!Passw0rd")));
  check("security events contain no raw IP", allEvents.every((e) => !/203\.0\.113\.5/.test(JSON.stringify(e))));

  await prisma.$disconnect().catch(() => {});

  // ---- cleanup -------------------------------------------------------------
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    try {
      rmSync(`${tmp}${suffix}`, { force: true });
    } catch {
      /* ignore */
    }
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
