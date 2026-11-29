// Self-hosted CAPTCHA engine — "Secured by IgnisPayments".
//
// Nothing here calls a third-party service: challenges are minted, solved and
// verified entirely by our own code, so there is no external API, no API key
// and no data leaving the gateway.
//
// Two tiers, chosen automatically from the request's risk:
//
//   * invisible   — the browser solves a tiny proof-of-work (a SHA-256 prefix
//                   puzzle). Real visitors only ever see the "Secured by
//                   IgnisPayments" badge; it just makes automated abuse cost CPU.
//   * interactive — when a request looks automated or abusive (known attack
//                   tooling, missing browser headers, a burst of requests, or
//                   an IP already carrying strikes) the visitor must click the
//                   matching icon before a token is minted.
//
// The token is stateless: the secret answer is sealed (encrypted then MAC'd)
// with a key derived from APP_SECRET, so any Worker isolate can verify it with
// no database write. The final, single-use result token is what the sign-up /
// sign-in routes require.

import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { sign, safeEqual, sha256Hex } from "./crypto";
import {
  clientIp,
  isAttackUserAgent,
  noteStrike,
  rateLimit,
  strikeBlockRemaining,
  suspectScore,
} from "./ratelimit";
import { checkRateLimit } from "./ratelimit-store";

export type CaptchaPurpose = "signup" | "login" | "admin";
export type CaptchaMode = "invisible" | "interactive";

/** A visitor has this long to solve a challenge before it is worthless. */
export const CHALLENGE_TTL_MS = 120_000;
/** A solved token must be spent this quickly (long enough to type credentials). */
export const RESULT_TTL_MS = 300_000;

/**
 * Icons the interactive grid can show. They must exist in `@/components/icons`;
 * the widget renders whatever names the server sends back.
 */
export const CAPTCHA_ICONS: readonly string[] = [
  "key",
  "wallet",
  "shield",
  "lock",
  "bolt",
  "globe",
  "card",
  "coins",
  "clock",
];

// ---------------------------------------------------------------------------
// sealing (encrypt-then-MAC) — subkey derived from APP_SECRET, never exposed
// ---------------------------------------------------------------------------

const SEAL_KEY = hexToBytes(sign("captcha.seal.v1"));

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/** HMAC-SHA256 in counter mode — a small, dependency-free stream cipher. */
function keystream(nonce: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let offset = 0;
  let counter = 0;
  while (offset < length) {
    const block = hmac(sha256, SEAL_KEY, concat(nonce, u32(counter++)));
    const take = Math.min(block.length, length - offset);
    out.set(block.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

/** Encrypt-then-MAC a JSON payload into a `<hex>.<mac>` token. */
function seal(value: unknown): string {
  const nonce = new Uint8Array(12);
  crypto.getRandomValues(nonce);
  const plaintext = utf8ToBytes(JSON.stringify(value));
  const stream = keystream(nonce, plaintext.length);
  const cipher = new Uint8Array(plaintext.length);
  for (let i = 0; i < plaintext.length; i++) cipher[i] = plaintext[i] ^ stream[i];
  const body = bytesToHex(nonce) + bytesToHex(cipher);
  return `${body}.${sign(body)}`;
}

/** Verify + decrypt a sealed token, or return null if it was tampered with. */
function open<T>(token: string): T | null {
  if (typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 24) return null;
  const body = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!safeEqual(mac, sign(body))) return null;
  const nonce = hexToBytes(body.slice(0, 24));
  const cipher = hexToBytes(body.slice(24));
  if (cipher.length === 0) return null;
  const stream = keystream(nonce, cipher.length);
  const plaintext = new Uint8Array(cipher.length);
  for (let i = 0; i < cipher.length; i++) plaintext[i] = cipher[i] ^ stream[i];
  try {
    return JSON.parse(new TextDecoder().decode(plaintext)) as T;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// proof of work
// ---------------------------------------------------------------------------

/** Leading zero *hex digits* a solution needs (4 bits each). 4 ≈ 65k hashes. */
function powDifficulty(mode: CaptchaMode): number {
  return mode === "interactive" ? 5 : 4;
}

/** True when SHA-256(`salt:counter`) starts with `difficulty` zero hex digits. */
export function powPrefixOk(salt: string, counter: string, difficulty: number): boolean {
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 8) return false;
  return sha256Hex(`${salt}:${counter}`).startsWith("0".repeat(difficulty));
}

// ---------------------------------------------------------------------------
// risk assessment
// ---------------------------------------------------------------------------

export type RiskAssessment = {
  score: number;
  mode: CaptchaMode;
  reasons: string[];
  /** Non-zero when the IP is currently blocked and should be turned away. */
  blockedSec: number;
};

/**
 * True when a User-Agent string looks like a real browser rather than a script.
 *
 * Our widget is only ever fetched by a browser, so a request that does not
 * identify as one is the single most useful cheap signal of automation. The
 * check is deliberately permissive: every real engine advertises an engine
 * token (`AppleWebKit`, `Gecko`, `Chrome`, …) and a reasonably long string.
 */
function looksLikeBrowser(ua: string | null): boolean {
  if (!ua) return false;
  const u = ua.toLowerCase();
  if (u.length < 30) return false;
  return /(mozilla|applewebkit|gecko|chrome|crios|firefox|fxios|edg|safari|opr)/.test(u);
}

/**
 * Decide how hard this request should be made to prove it is human.
 *
 * Every signal is cheap and individually weak; together they separate a real
 * browser from a script. An IP that is already blocked is refused outright.
 */
export function assessCaptchaRisk(req: Request): RiskAssessment {
  const ip = clientIp(req);
  const reasons: string[] = [];

  const blockedSec = strikeBlockRemaining(ip);
  if (blockedSec > 0) {
    return { score: 100, mode: "interactive", reasons: ["blocked"], blockedSec };
  }

  let score = 0;

  const ua = req.headers.get("user-agent");
  if (isAttackUserAgent(ua)) {
    score += 6;
    reasons.push("attack-tool");
  }
  if (!looksLikeBrowser(ua)) {
    // A CAPTCHA endpoint should only ever be touched by a browser widget.
    score += 3;
    reasons.push(!ua || ua.trim().length < 12 ? "no-user-agent" : "non-browser-ua");
  }
  const accept = req.headers.get("accept");
  const lang = req.headers.get("accept-language");
  if (!accept && !lang) {
    score += 1;
    reasons.push("no-accept-headers");
  }
  const secFetch = req.headers.get("sec-fetch-mode") ?? req.headers.get("sec-fetch-site");
  if (!secFetch) {
    score += 1;
    reasons.push("no-sec-fetch");
  }
  if (!req.headers.get("sec-ch-ua") && typeof ua === "string" && /chrome|chromium|edg|edge/i.test(ua)) {
    score += 1;
    reasons.push("no-client-hints");
  }
  if (suspectScore(req) >= 3) {
    score += 2;
    reasons.push("suspect-request");
  }

  // A burst of challenge requests from one IP is itself a signal.
  const rl = rateLimit(`captcha:${ip}`, 25, 60_000);
  if (!rl.allowed) {
    score += 4;
    reasons.push("issue-rate");
  }

  const mode: CaptchaMode = score >= 3 ? "interactive" : "invisible";
  return { score, mode, reasons, blockedSec: 0 };
}

// ---------------------------------------------------------------------------
// issuing
// ---------------------------------------------------------------------------

export type PublicChallenge = {
  /** Echo this back to `/api/captcha/verify` together with the solution. */
  token: string;
  mode: CaptchaMode;
  /** Required leading zero hex digits in the proof of work. */
  difficulty: number;
  /** Public salt the proof of work is built on. */
  salt: string;
  expiresInMs: number;
  /** Interactive mode only: the 3×3 icon grid. */
  tiles?: string[];
  /** Interactive mode only: the icon the visitor must click. */
  target?: string;
};

type ChallengeState = {
  cid: string;
  purpose: CaptchaPurpose;
  mode: CaptchaMode;
  difficulty: number;
  salt: string;
  exp: number;
  ipHash: string;
  /** Index of the winning tile, or -1 when there is no interactive step. */
  answer: number;
};

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Mint a fresh challenge, or report that this IP is temporarily blocked. */
export function issueChallenge(
  req: Request,
  purpose: CaptchaPurpose,
): PublicChallenge | { blockedSec: number } {
  const risk = assessCaptchaRisk(req);
  if (risk.blockedSec > 0) return { blockedSec: risk.blockedSec };

  const ipHash = sha256Hex(clientIp(req)).slice(0, 16);
  const salt = randomHex(16);
  const difficulty = powDifficulty(risk.mode);

  let tiles: string[] | undefined;
  let target: string | undefined;
  let answer = -1;

  if (risk.mode === "interactive") {
    tiles = shuffle([...CAPTCHA_ICONS]).slice(0, 9);
    answer = Math.floor(Math.random() * tiles.length);
    target = tiles[answer];
  }

  const state: ChallengeState = {
    cid: randomHex(8),
    purpose,
    mode: risk.mode,
    difficulty,
    salt,
    exp: Date.now() + CHALLENGE_TTL_MS,
    ipHash,
    answer,
  };

  const out: PublicChallenge = {
    token: seal(state),
    mode: risk.mode,
    difficulty,
    salt,
    expiresInMs: CHALLENGE_TTL_MS,
  };
  if (tiles) out.tiles = tiles;
  if (target) out.target = target;
  return out;
}

// ---------------------------------------------------------------------------
// verifying
// ---------------------------------------------------------------------------

export type VerifyOutcome =
  | { ok: true; token: string }
  | { ok: false; code: string; error: string };

/** Check a solution and, on success, hand back a single-use result token. */
export function verifyChallenge(
  req: Request,
  input: { token?: unknown; counter?: unknown; picks?: unknown },
): VerifyOutcome {
  const state = open<ChallengeState>(typeof input.token === "string" ? input.token : "");
  const ip = clientIp(req);

  if (!state || typeof state.answer !== "number") {
    return { ok: false, code: "BAD_TOKEN", error: "Verification challenge was not recognised. Please retry." };
  }
  if (state.exp < Date.now()) {
    noteStrike(ip, 1);
    return { ok: false, code: "EXPIRED", error: "The challenge expired. Please retry." };
  }
  if (state.ipHash !== sha256Hex(ip).slice(0, 16)) {
    noteStrike(ip, 2);
    return { ok: false, code: "IP_MISMATCH", error: "Verification could not be completed. Please retry." };
  }

  const rl = rateLimit(`captcha-verify:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    noteStrike(ip, 1);
    return { ok: false, code: "RATE_LIMITED", error: "Too many attempts. Please wait and retry." };
  }

  const counter = typeof input.counter === "string" ? input.counter : "";
  if (!counter || !powPrefixOk(state.salt, counter, state.difficulty)) {
    noteStrike(ip, 1);
    return { ok: false, code: "POW", error: "Verification failed. Please try again." };
  }

  if (state.mode === "interactive") {
    const picks = Array.isArray(input.picks) ? input.picks : [];
    const pick = typeof picks[0] === "number" ? picks[0] : NaN;
    if (pick !== state.answer) {
      noteStrike(ip, 2);
      return { ok: false, code: "WRONG_PICK", error: "That wasn't the right one. Please try again." };
    }
  }

  const result = seal({
    purpose: state.purpose,
    ipHash: state.ipHash,
    exp: Date.now() + RESULT_TTL_MS,
    jti: randomHex(12),
  });
  return { ok: true, token: result };
}

// ---------------------------------------------------------------------------
// consuming (called by the auth routes)
// ---------------------------------------------------------------------------

type ResultState = { purpose: CaptchaPurpose; ipHash: string; exp: number; jti: string };

// Best-effort once-only enforcement per isolate. Tokens are also IP-bound and
// short-lived, so the residual replay window across isolates is tiny.
const usedResults = new Map<string, number>();
const MAX_USED = 20_000;

function pruneUsed(now: number): void {
  for (const [jti, exp] of usedResults) if (exp <= now) usedResults.delete(jti);
  if (usedResults.size >= MAX_USED) {
    let removed = 0;
    for (const jti of usedResults.keys()) {
      usedResults.delete(jti);
      if (++removed >= MAX_USED / 2) break;
    }
  }
}

export type ConsumeOutcome = { ok: true } | { ok: false; code: string; error: string };

/** Operator escape hatch: set CAPTCHA_ENABLED=false to disable enforcement. */
export function captchaEnabled(): boolean {
  const v = (process.env.CAPTCHA_ENABLED ?? "").trim().toLowerCase();
  return v !== "false" && v !== "0" && v !== "off";
}

/**
 * Spend a result token for `purpose`. Single-use, IP-bound, short-lived.
 *
 * Once-only is enforced in two layers so a token cannot be replayed even when
 * the two requests land on *different* Cloudflare isolates (which do not share
 * memory):
 *
 *   1. a per-isolate `Map` fast path (no I/O) — rejects an obvious immediate
 *      replay, and keeps single-instance deployments working with no backend;
 *   2. an atomic, distributed check through the shared counter store
 *      (`checkRateLimit` with a limit of 1) — the first isolate to record the
 *      token's `jti` wins, any later use sees a count > 1 and is rejected.
 *
 * The distributed check fails safe to the local limiter when no shared store is
 * configured or the store is unreachable, so behaviour is never weakened.
 */
export async function consumeCaptcha(
  req: Request,
  purpose: CaptchaPurpose,
  token: unknown,
): Promise<ConsumeOutcome> {
  if (!captchaEnabled()) return { ok: true };

  const state = open<ResultState>(typeof token === "string" ? token : "");
  if (!state) {
    return { ok: false, code: "CAPTCHA_FAILED", error: "Human verification failed. Please try again." };
  }
  if (state.purpose !== purpose) {
    return { ok: false, code: "CAPTCHA_FAILED", error: "Human verification failed. Please try again." };
  }
  const now = Date.now();
  if (state.exp < now) {
    return { ok: false, code: "CAPTCHA_EXPIRED", error: "Verification expired. Please try again." };
  }
  if (state.ipHash !== sha256Hex(clientIp(req)).slice(0, 16)) {
    return { ok: false, code: "CAPTCHA_FAILED", error: "Human verification failed. Please try again." };
  }
  if (usedResults.has(state.jti)) {
    return { ok: false, code: "CAPTCHA_REPLAY", error: "Verification already used. Please try again." };
  }

  // Distributed once-only: the first isolate to record this `jti` in the shared
  // store wins; any later use (here or on another isolate) sees a count > 1.
  // The window is the token's remaining lifetime, so the row expires with it.
  const ttlMs = Math.max(1_000, state.exp - now);
  const once = await checkRateLimit(`captcha-used:${state.jti}`, 1, ttlMs, now);
  if (!once.allowed) {
    return { ok: false, code: "CAPTCHA_REPLAY", error: "Verification already used. Please try again." };
  }

  usedResults.set(state.jti, state.exp);
  pruneUsed(now);
  return { ok: true };
}
