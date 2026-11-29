# HTTP-Level Rate-Limiting E2E Report — Round 5

**Date:** 2026-11-29
**Round:** 5 (final technical hardening)
**Harness:** `scripts/ratelimit-http-e2e.mjs` (`npm run ratelimit-http-test`)
**Result:** **25/25 assertions passed**

![status](https://img.shields.io/badge/status-RESOLVED__AND__VERIFIED-brightgreen)

## 1. Why this test exists

Round 4 proved the rate limiter at the **decision level** (unit tests calling
`checkRateLimit` / `decide`). It did not prove the limiter end-to-end over
**real HTTP** through the running application, against a shared store. This
report closes that gap.

## 2. Method — what is actually running

- The **real production build** (`next start`) is booted as **two separate
  app instances** on `127.0.0.1:3101` and `127.0.0.1:3102`, so the "two
  instances share one store" property is genuine and not simulated.
- A **controlled PostgREST double** runs on `127.0.0.1:54399`. It implements the
  exact contract the app's `rpcCall` uses — `POST /rest/v1/rpc/rate_limit_hit`
  with `{ p_key, p_window_ms, p_now }` returning `[{ count, reset_at }]` — plus
  `/__control/{reset,fail,recover,state}` endpoints so the test can force store
  failure and recovery and inspect recorded keys.
- Both instances run with `RATE_LIMIT_STORE=db`, `SUPABASE_URL` pointing at the
  double, a **synthetic** `APP_SECRET`/mnemonic, `CAPTCHA_ENABLED=false`, and all
  background workers off, via `syntheticE2eEnv()` (see the isolation report).
- The database is a **copy** of the synthetic SQLite seed at `.e2e/rl.db`.
- Client identity is driven with `cf-connecting-ip`, which is authoritative and
  not client-spoofable when running on the edge.

No production host, credential, database or endpoint is contacted.

## 3. What was proven

The core limiter is exercised through `POST /api/auth/verify`, which calls
`checkRateLimit(key, 20, 60_000)` directly (no other layer), so the assertions
describe the limiter itself.

| # | Property | Assertion | Result |
|---|---|---|---|
| 1 | Normal traffic is not throttled | a wrong-credential login returns **401** (not 429); an invalid verify token returns **400** (not 429) | ✓ |
| 2 | Limit enforced | first **20** verify requests allowed; the 21st returns **429** | ✓ |
| 3 | Retry-After present and windowed | 429 carries a numeric `Retry-After` within 1–60 s | ✓ |
| 4 | Per-client isolation | a different `cf-connecting-ip` is not affected by another IP's block | ✓ |
| 5 | Multi-instance shared store | **10 on A + 10 on B** allowed; the **21st** is blocked across instances | ✓ |
| 6 | Concurrency counted exactly | **exactly 20 of 45** concurrent requests allowed, **exactly 25** blocked (no race) | ✓ |
| 7 | Store failure is fail-safe | with the store returning 500, the **local** limiter still enforces 20/22 | ✓ |
| 8 | Fallback is bounded | the fallback is per-process (a peer allows the same fresh key) — the limit is never *opened* | ✓ |
| 9 | Recovery | after the store returns, the **shared** limit is enforced again and the store recorded `verify:<ip>` | ✓ |
| 10 | Window expiry | 20 allowed, 21st 429, after ~61 s the client is allowed again | ✓ |
| 11 | Login strike escalation | 6 failed logins → 429 with `Retry-After: 900` (15-minute block) | ✓ |
| 12 | Auth endpoints protected | `/api/admin/login` is rate limited; login stays 401 for the first few attempts | ✓ |

## 4. Note on the login endpoint (why verify carries the limiter assertions)

`/api/auth/login` applies **two** layers:

1. a per-IP limiter, `checkRateLimit("login:<ip>", 10, 5*60_000)`, and
2. a **strike tally** — each failed credential check calls
   `noteStrike(ip, 2)`; at the threshold of **12** the IP is blocked for
   **15 minutes** with `Retry-After: 900` (`src/lib/ratelimit.ts`).

So an attacker (or test) sending wrong passwords is blocked by the strike layer
after **6** attempts — *before* the 10-per-5-minute limiter is reached. The
Round-5 harness asserts that escalation explicitly (row 11) and uses
`/api/auth/verify` — a pure `checkRateLimit` caller — for the limiter-behaviour
rows. This is a documentation/measurement correction, not a code change to
login.

## 5. Isolation note

The first draft of this harness assumed login's limiter was the only gate and
failed four assertions by hitting the strike layer. Rather than weaken the
assertions, the harness was corrected to model the system accurately and to test
each layer where it actually applies. No production code was changed to make the
test pass.

## 6. Status

| Item | Status |
|---|---|
| HTTP-level enforcement (429 + Retry-After) | **RESOLVED_AND_VERIFIED** (25/25) |
| Per-client isolation over HTTP | **RESOLVED_AND_VERIFIED** |
| Multi-instance shared store | **RESOLVED_AND_VERIFIED** |
| Concurrency exactness | **RESOLVED_AND_VERIFIED** |
| Fail-safe on store failure | **RESOLVED_AND_VERIFIED** |
| Recovery after store returns | **RESOLVED_AND_VERIFIED** |
| Fixed-window expiry over HTTP | **RESOLVED_AND_VERIFIED** |
| Login strike escalation | **RESOLVED_AND_VERIFIED** |
| Fallback is per-instance (ISS-06) | **PARTIALLY_RESOLVED** (documented limitation; never opens the limit) |

---

## Deployment Status

- **Deployed this round?** **NO** — test harness only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not contacted; the double is a local loopback stand-in.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
