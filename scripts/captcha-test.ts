// Self-hosted CAPTCHA engine tests (offline, no network, no DB).
//
//   npx tsx scripts/captcha-test.ts   (or: npm run captcha-test)

import {
  issueChallenge,
  verifyChallenge,
  consumeCaptcha,
  powPrefixOk,
  type PublicChallenge,
} from "../src/lib/captcha";
import { sha256Hex } from "../src/lib/crypto";
import {
  MemoryCounterStore,
  _setStoreForTests,
  _resetSharedStoreForTests,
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

const IP = "203.0.113.7";
const URL_ = "https://cryptopay.test/api/captcha/challenge";

const BROWSER_HEADERS: Record<string, string> = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml",
  "accept-language": "en-US,en;q=0.9",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
  "sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
  "cf-connecting-ip": IP,
};

function req(headers: Record<string, string>): Request {
  return new Request(URL_, { method: "POST", headers });
}

/** Brute-force the proof of work exactly like the browser widget does. */
function solve(salt: string, difficulty: number): string {
  const prefix = "0".repeat(difficulty);
  for (let i = 0; i < 30_000_000; i++) {
    if (sha256Hex(`${salt}:${i}`).startsWith(prefix)) return String(i);
  }
  throw new Error("could not solve proof of work");
}

function issue(headers: Record<string, string>, purpose: "signup" | "login" | "admin"): PublicChallenge {
  const out = issueChallenge(req(headers), purpose);
  if ("blockedSec" in out) throw new Error("unexpectedly blocked");
  return out;
}

// ---- invisible tier --------------------------------------------------------
const ch = issue(BROWSER_HEADERS, "signup");
check("browser request gets the invisible tier", ch.mode === "invisible", ch.mode);
check("challenge carries a token, salt and difficulty", Boolean(ch.token) && Boolean(ch.salt) && ch.difficulty > 0);
check("invisible challenge has no interactive tiles", ch.tiles === undefined);

const counter = solve(ch.salt, ch.difficulty);
check("proof-of-work prefix matches", powPrefixOk(ch.salt, counter, ch.difficulty));

const badPow = verifyChallenge(req(BROWSER_HEADERS), { token: ch.token, counter: "definitely-not-valid" });
check("wrong proof of work is rejected", !badPow.ok && badPow.code === "POW", JSON.stringify(badPow));

const ok = verifyChallenge(req(BROWSER_HEADERS), { token: ch.token, counter });
check("valid solution yields a result token", ok.ok === true && typeof (ok as { token?: string }).token === "string");
const resultToken = ok.ok ? ok.token : "";

// ---- tampering -------------------------------------------------------------
const tampered = verifyChallenge(req(BROWSER_HEADERS), { token: ch.token.slice(0, -2) + "ff", counter });
check("tampered challenge token is rejected", !tampered.ok && tampered.code === "BAD_TOKEN", tampered.ok ? "" : tampered.code);

// The remainder exercises the (now async) result-token consumer. The offline
// runner transpiles scripts as CommonJS, so top-level `await` is unavailable;
// the async part lives in `run()`.
async function run(): Promise<void> {
  // ---- consuming the result token ------------------------------------------
  const spend1 = await consumeCaptcha(req(BROWSER_HEADERS), "signup", resultToken);
  check("result token is accepted for its purpose", spend1.ok === true);
  const spend2 = await consumeCaptcha(req(BROWSER_HEADERS), "signup", resultToken);
  check("result token cannot be reused", !spend2.ok && spend2.code === "CAPTCHA_REPLAY", spend2.ok ? "" : spend2.code);

  const ch2 = issue(BROWSER_HEADERS, "signup");
  const c2 = solve(ch2.salt, ch2.difficulty);
  const ok2 = verifyChallenge(req(BROWSER_HEADERS), { token: ch2.token, counter: c2 });
  const wrongPurpose = await consumeCaptcha(req(BROWSER_HEADERS), "login", ok2.ok ? ok2.token : "");
  check("token is bound to its purpose", !wrongPurpose.ok && wrongPurpose.code === "CAPTCHA_FAILED", wrongPurpose.ok ? "" : wrongPurpose.code);

  // ---- distributed once-only (two isolates, one shared store) --------------
  // The per-isolate Map cannot see a replay that lands on another isolate, so a
  // shared counter store backs the result token. Two concurrent consumes (as if
  // they hit two isolates) must let exactly one through.
  const chX = issue(BROWSER_HEADERS, "signup");
  const cX = solve(chX.salt, chX.difficulty);
  const okX = verifyChallenge(req(BROWSER_HEADERS), { token: chX.token, counter: cX });
  _setStoreForTests(new MemoryCounterStore());
  const concurrent = await Promise.all([
    consumeCaptcha(req(BROWSER_HEADERS), "signup", okX.ok ? okX.token : ""),
    consumeCaptcha(req(BROWSER_HEADERS), "signup", okX.ok ? okX.token : ""),
  ]);
  const allowedCount = concurrent.filter((o) => o.ok).length;
  check("shared store admits only one of two concurrent uses", allowedCount === 1, concurrent.map((o) => (o.ok ? "ok" : o.code)).join(","));
  _resetSharedStoreForTests();

  // ---- interactive tier (attack tooling / non-browser UA) ------------------
  const SCRIPT_HEADERS = { ...BROWSER_HEADERS, "user-agent": "probe/1" };
  const script = issue(SCRIPT_HEADERS, "login");
  check("non-browser user agent gets the interactive tier", script.mode === "interactive", script.mode);

  const ATTACK_HEADERS = { ...BROWSER_HEADERS, "user-agent": "sqlmap/1.7.2#stable (https://sqlmap.org)" };
  const attack = issue(ATTACK_HEADERS, "login");
  check("attack tooling gets the interactive tier", attack.mode === "interactive", attack.mode);
  check("interactive challenge exposes a 3×3 grid", Array.isArray(attack.tiles) && attack.tiles.length === 9);
  check("interactive target is present in the grid", typeof attack.target === "string" && Boolean(attack.tiles?.includes(attack.target)));

  if (attack.mode === "interactive" && attack.tiles && attack.target) {
    const answer = attack.tiles.indexOf(attack.target);
    const wrong = (answer + 1) % attack.tiles.length;
    const c3 = solve(attack.salt, attack.difficulty);

    const badPick = verifyChallenge(req(ATTACK_HEADERS), { token: attack.token, counter: c3, picks: [wrong] });
    check("wrong icon is rejected", !badPick.ok && badPick.code === "WRONG_PICK", badPick.ok ? "" : badPick.code);

    const goodPick = verifyChallenge(req(ATTACK_HEADERS), { token: attack.token, counter: c3, picks: [answer] });
    check("correct icon yields a result token", goodPick.ok === true);
  }

  // ---- operator kill switch ------------------------------------------------
  const saved = process.env.CAPTCHA_ENABLED;
  process.env.CAPTCHA_ENABLED = "false";
  const disabled = await consumeCaptcha(req(BROWSER_HEADERS), "signup", "garbage");
  check("CAPTCHA_ENABLED=false disables enforcement", disabled.ok === true);
  if (saved === undefined) delete process.env.CAPTCHA_ENABLED;
  else process.env.CAPTCHA_ENABLED = saved;
}

run()
  .then(() => {
    console.log(`\n${passed} passed, ${failed} failed.`);
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });