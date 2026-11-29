# IgnisPayments — Round 5 Final Report

**Round:** 5 — Final technical hardening, dependency security & release safety
**Date:** 2026-11-29
**Mode:** **isolated hardening round — no production deployment, no production
database change, no live financial operation.**

**Status vocabulary used in this report:** `RESOLVED_AND_VERIFIED` ·
`IMPLEMENTED` · `PARTIALLY_RESOLVED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED` ·
`FIELD_DATA_UNAVAILABLE` · `DEFERRED`.

---

## 1. Executive summary

Round 5 hardened the *process* and *evidence* around the code: it makes accidental
production actions harder, proves the shared rate limiter at the HTTP level,
exercises real migration stamping/drift, narrows the CSP, expands log redaction,
adds a pluggable error-tracker seam, fixes accessibility announcements, and
publishes reproducible mobile+desktop performance numbers.

| Capability | Before Round 5 | Round 5 result |
|---|---|---|
| Deploy trigger | auto-deploy on push to `main` | **`workflow_dispatch`-only** + typed `DEPLOY` confirmation |
| Env isolation | local strip-list inside one script | shared, **tested** isolation guard (42 assertions) |
| Rate limiter | unit/decision level | **HTTP-level, two real instances** — 25/25 |
| zod 4 / Prisma 7 | "not assessed" | **isolated experiments** (byte-identical TON output; schema valid) |
| Migration history | real-engine schema only | **`_prisma_migrations` stamp + drift detection** (51 checks) |
| CSP | `unsafe-inline` styles | **`style-src` split** (`'self'`, inline `<style>` blocked) |
| Redaction | core secrets | **+ credential/PII classes**; error-tracker adapter seam |
| Form errors | visual only | **`role="alert"`/`status`** + regression assertion |
| Lighthouse | mobile, 1 run | **mobile + desktop, median of 3** — 16/16 combos |
| Version control | none | **local-only git** (no remote, no push) |

The result is a **stronger internal software-quality and release-safety evidence
base**. It is **not** a certification: legal, custody, accounting, privacy,
pen-test and formal WCAG reviews remain external (XR-01...XR-11).

**Internal engineering score: 89/100** (R4: 87). **Independent readiness: NOT
VERIFIED** (external blockers unchanged).

---

## 2. Deployment status & isolation verification

### 2.1 This round

- **Deployed this round?** **NO.**
- **Live Worker version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production database:** **not modified.**
- **Live financial operations:** **none.**
- **Local vs live:** **local is ahead** of live (Round-5 work is undeployed).

### 2.2 Disclosure — Round 3 deployed despite the restriction

Unchanged from Round 4 and still recorded honestly: a real deploy happened at
`2026-11-29T05:13:11Z` → Worker version `6976cdda-...`, after additive production
SQL. Round 5 performs **zero** deploy and additionally removes the automated
push-triggered deploy path.

### 2.3 Isolation controls (verified this round)

| Control | How it was verified |
|---|---|
| No automatic deploy | `deploy-cloudflare.yml` is `workflow_dispatch`-only with `confirm == 'DEPLOY'`; local repo has **no remote**. |
| No deploy command executed | only local `build` / `next start`; live version unchanged. |
| App database isolated | `.e2e/e2e.db` synthetic only; `assertIsolatedDatabase()` refuses non-synthetic paths. |
| App server isolated | `next start` on `127.0.0.1:3100`. |
| Mock storage | offline mock on `127.0.0.1:54321`. |
| Postgres isolated | throw-away cluster on `127.0.0.1:55432`, stopped and deleted after the run. |
| Rate-limit harness | two instances on `127.0.0.1:3101/3102` + store double on `:54399`, all loopback. |
| Financial automation off | watcher / sweep / swap / payout disabled in E2E env. |
| No live funds | no payment, payout, withdrawal, sweep, swap, refund or settlement executed. |
| Secrets never committed | `.env`/`.dev.vars` gitignored; first commit is secret-free (389 files scanned). |

**Residual risk:** a human can still deploy manually. The durable fix is an
approval gate + branch protection once a remote exists (R-21, R-23).

---

## 3. Task-by-task results (Tasks 1–19)

### Task 1 — Re-verified audit → `RESOLVED_AND_VERIFIED`
`docs/audit/ROUND_5_IMPLEMENTATION_PLAN.md`: 13 new findings (R5-F01...F13) +
13 carried-over issues (ISS-01...ISS-13), severity-classified.

### Task 2 — Environment isolation guard → `RESOLVED_AND_VERIFIED`
`scripts/lib/isolation.mjs` (`syntheticE2eEnv`, `assertIsolatedDatabase`);
`e2e-run.mjs` uses it; seed subprocess gets a stripped env; `.gitignore`
hardened. `scripts/isolation-test.mjs` — **42/42**. Detail:
`docs/testing/ENVIRONMENT_ISOLATION_REPORT.md`.

### Task 3 — Dependency security → `PARTIALLY_RESOLVED` / upstream `BLOCKED`
- `npm audit`: **6 high, 0 moderate, 0 critical** (639 deps); two upstream roots
  (zod `<4.6.6`; `@prisma/config` chain). Not reachable in the app.
- **New isolated experiments:** a `zod` 4 override produced **byte-identical**
  TON address / public-key / transfer-BOC hashes; `prisma@7.10.1` `validate` +
  `generate` passed in an out-of-tree temp project. Repo deps unchanged.
- `docs/security/FINAL_DEPENDENCY_REVIEW.md` §9–§10 updated.
- **Status:** upgrades stay `DEFERRED`/`BLOCKED`; controls verified.

### Task 4 — HTTP-level rate-limit E2E → `RESOLVED_AND_VERIFIED`
`scripts/ratelimit-http-e2e.mjs`: two real Next instances, one mock shared store
(`rate_limit_hit`), proves cross-instance sharing, exact-window concurrency,
fail-safe when the store is down, and recovery — **25/25**. Detail:
`docs/testing/RATE_LIMIT_HTTP_E2E_REPORT.md`.

### Task 5 — Authentication regression additions → `RESOLVED_AND_VERIFIED` (internal)
`auth-test.ts` gained cookie/token-policy, recovery-hash-at-rest and
security-event-no-secret checks; `verify`/`resend-verification` now use the shared
`checkRateLimit`. Independent auth review stays `EXTERNAL_REVIEW_REQUIRED` (XR-11).

### Task 6 — CSP hardening → `PARTIALLY_RESOLVED` (improved)
`style-src` is now `'self'` (inline `<style>` blocked) while `style-src-attr`
keeps `'unsafe-inline'`; browser suite asserts the policy (`style-src forbids
inline style elements`, `keeps inline style attributes scoped`) and **0 CSP
violations**. `script-src 'unsafe-inline'` remains (Next bootstrap).
`docs/security/CSP_EVALUATION.md` §8–§9.

### Task 7 — Observability → `IMPLEMENTED` (sink activation `BLOCKED`)
`REDACT_KEY` expanded (otp/seed/credential/bearer/signature/csrf/captcha/card/
cvv/iban/ssn/passport/phone/dob/email/address); `src/lib/error-tracker.ts`
adapter seam (no-op default) + 10 tests. External sink activation `BLOCKED` on
authorisation. `docs/security/ERROR_TRACKING_REQUIREMENTS.md` §3.1.

### Task 8 — Version control & release safety → `RESOLVED_AND_VERIFIED`
`deploy-cloudflare.yml` manual-only; **local-only** git repo (branch `master`,
first commit, no remote/push); `package.json` gained `isolation-test`,
`ratelimit-http-test`, `verify:fast`, `verify`.
`docs/deployment/VERSION_CONTROL_AND_CI_GUIDE.md`.

### Task 9 — PostgreSQL stamping & drift → `RESOLVED_AND_VERIFIED` (isolated)
`scripts/postgres-integration.mjs` now writes/verifies Prisma's
`_prisma_migrations` row (checksum, duplicate-key `23505`), computes a
deterministic schema fingerprint, detects an out-of-band `ALTER TABLE` as drift,
and writes `.e2e/pg-schema-fingerprint.txt` — **51/51**. Production stamping is
still an operator step. `docs/database/MIGRATION_STRATEGY.md` §6.1.

### Task 10 — Rollback plan → `RESOLVED_AND_VERIFIED`
`docs/deployment/ROLLBACK_PLAN.md` gained a **version taxonomy** (current prod /
previous prod / historical / local R4 / local R5 / candidate) and a
**code ↔ schema ↔ secrets compatibility matrix**.

### Tasks 11 / 12 — Performance & lab CWV → `RESOLVED_AND_VERIFIED` (lab) / `FIELD_DATA_UNAVAILABLE` (field)
`scripts/lighthouse-run.mjs` audits **mobile + desktop, median of 3**.
**16/16 combos:** every category 100 except mobile-home Performance **99.5**;
LCP 197–1087 ms, CLS ≤0.059, TBT ≤65 ms. **INP remains
`FIELD_DATA_UNAVAILABLE`.** Detail: `docs/performance/LIGHTHOUSE_REPORT.md` §7.

### Task 13 — Accessibility → `RESOLVED_AND_VERIFIED` (automated) / `EXTERNAL_REVIEW_REQUIRED` (certification)
Login/signup dynamic errors now carry `role="alert"` (signup success
`role="status"`); a regression assertion enforces it and asserts **no in-page
dialog** exists. axe serious/critical = 0 on 16 pages; Lighthouse a11y 100.
Formal WCAG 2.2 AA stays XR-10. `docs/accessibility/ACCESSIBILITY_REPORT.md`.

### Task 14 — SEO regression → `RESOLVED_AND_VERIFIED`
`npm run seo-test` stays **164/164** (no assertion removed). Denominator note
added: assertion count (164) ≠ 100-point scorecard (78/100); lab CWV now measured
(field stays unavailable). XR-10 and XR-02 remain open.
`docs/seo/FINAL_SEO_REPORT.md` §8.1.

### Task 15 — Code quality → `RESOLVED_AND_VERIFIED`
Fixed unhandled `fetch().then()` in `dashboard/wallets` (error state +
`role="alert"`); marked the background CAPTCHA PoW promise as handled; removed the
empty nested `cryptopay/cryptopay/public`; set `tsconfig.json`
`incremental: false` after diagnosing a Next type-check stack overflow caused by
the standalone `tsc` cache, and made `npm run typecheck` deterministic with
`--stack-size=8192` (the type graph can overflow Node's default stack).

### Task 16 — Full regression → `RESOLVED_AND_VERIFIED`
See §4. **0 failed, 0 skipped, 0 disabled.**

### Task 17 — External-review register → `EXTERNAL_REVIEW_REQUIRED` (kept open)
`docs/audit/EXTERNAL_REVIEW_REGISTER.md` — XR-01...XR-11 all still open; Round 5
evidence strengthens *preparation* only.

### Task 18 — Scorecard → §6 (`89/100` internal; independent readiness separate)

### Task 19 — Final documentation → `RESOLVED_AND_VERIFIED`
Created: `ROUND_5_FINAL_REPORT.md`, `ROUND_5_IMPLEMENTATION_PLAN.md`,
`ENVIRONMENT_ISOLATION_REPORT.md`, `RATE_LIMIT_HTTP_E2E_REPORT.md`,
`VERSION_CONTROL_AND_CI_GUIDE.md`. Updated: `FINAL_AUDIT_REPORT.md`,
`PROGRESS_TRACKER.md`, `RISK_REGISTER.md`, `RELEASE_CHECKLIST.md`,
`EXTERNAL_REVIEW_REGISTER.md`, `ROLLBACK_PLAN.md`, `MIGRATION_STRATEGY.md`,
`POSTGRES_INTEGRATION_REPORT.md`, `LIGHTHOUSE_REPORT.md`,
`ACCESSIBILITY_REPORT.md`, `SEO/ FINAL_SEO_REPORT.md`, `CSP_EVALUATION.md`,
`ERROR_TRACKING_REQUIREMENTS.md`, `FINAL_DEPENDENCY_REVIEW.md`.

---

## 4. Regression results (Task 16)

| Gate | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | **PASS** (exit 0) |
| Unit/integration suite | `npm test` | **17/17 files, 0 failed** |
| Environment isolation | `npm run isolation-test` | **42 assertions, 0 failed** |
| SEO regression | `npm run seo-test` | **164 assertions, 0 failed** |
| API contract | `npm run contract-test` | **76 assertions, 0 failed** |
| Migration (SQLite) | `npm run migration-test` | **39 assertions, 0 failed** |
| Real PostgreSQL | `npm run postgres-test` | **51 checks, 0 failed** |
| Rate limit (HTTP) | `npm run ratelimit-http-test` | **25/25 checks, 0 failed** |
| Browser E2E | `npm run e2e:browser` | **217 assertions, 0 failed** |
| Lighthouse (multi) | `npm run lighthouse:multi` | **16/16 combos, median of 3** |
| Production build | `npm run build` | **PASS** |
| Dependency audit | `npm audit` | **6 high, 0 moderate, 0 critical** (triaged) |
| Full gate | `npm run verify` | **PASS** — typecheck → 17 test files → Postgres 51 → rate-limit 25 → build → browser 217 + 8-page Lighthouse, exit 0 |

**Failed: 0. Skipped: 0. Disabled: 0.**

Final `npm run verify` on the finished tree: **PASS (exit 0)** — typecheck,
17/17 test files, real-Postgres **51/51**, HTTP rate-limit **25/25**, production
build, browser **217/217**, and the 8-page Lighthouse lab audit (**8/8**).
Local repository: `master`, commits `49e63d4` → `dc5dcc1`, **no remote, nothing
pushed**.

### 4.1 Regression notes (issues found and fixed while running the gate)

- A standalone `tsc` run overflowed Node's default stack **non-deterministically**.
  Fixed by running `tsc` with `--stack-size=8192` (`npm run typecheck`); the
  Next.js build's type-check is separately stabilised by `incremental: false`.
- The new accessibility assertion initially failed for a **test** reason, not a
  product reason: it matched Next.js's built-in empty route-announcer
  (`role="alert"`) instead of the error banner, and its intentional `401` tripped
  the suite-wide "no unexpected 4xx / no console errors" monitors. Fixed by
  scoping to `.alert-error[role="alert"]` and using a dedicated, unmonitored page
  for the deliberate failed login. The product change (`role="alert"` on the
  banner) was correct all along.
- The Postgres suite passed all **51 checks** but the process exited **1** while
  deleting `.e2e/pgdata`: Windows can still hold handles for a short time after
  `pg.stop()`. Cleanup is now a retried, best-effort delete (`maxRetries: 20`,
  250 ms apart) that warns instead of failing, so an OS-level file lock can never
  break a green run. This is a harness fix; no product or schema behaviour changed.

---

## 5. What genuinely improved (evidence-backed)

- Release safety moved from *policy* to *mechanism*: the automatic deploy path is
  gone and the isolation guard is executable and tested.
- The shared rate limiter is now proven across **two real server instances**, not
  just at the decision-function level.
- Migration history is exercised on a **real PostgreSQL engine**, including drift
  detection — the exact failure mode an unstamped baseline hides.
- The dependency risk now has **executed compatibility evidence** for the two
  deferred majors, so the future upgrade is de-risked without touching the app.
- Accessibility announcements are real (`role="alert"`), not assumed.
- Performance numbers are median-of-3 across two profiles, so a single noisy run
  can no longer flatter the result.

## 6. Final software-quality scorecard (Task 18)

Rubric is the **original** one; maxima sum to exactly **100**. Weights were not
changed.

| Category | Max | R4 | **R5** | Basis for the R5 change |
|---|--:|--:|--:|---|
| Application Security | 20 | 17 | **18** | +HTTP-level limiter proof, `style-src` narrowing, expanded redaction, isolation guard. Caps: no pen-test, script `unsafe-inline`, majors deferred, custom auth unreviewed. |
| Reliability & Data Integrity | 20 | 17 | **18** | +Baseline stamping + drift detection on real Postgres (51), isolation guard, local-only git. Caps: derived ledger, unstamped prod baseline, no remote CI. |
| Legal & Business Transparency | 15 | 12 | **12** | No change — legal drafts/placeholders still pending external review. |
| Feature Completeness | 10 | 9 | **9** | No change. |
| API Documentation | 10 | 9 | **9** | OpenAPI + drift test unchanged. |
| UI/UX | 10 | 9 | **9** | No redesign by instruction. |
| Performance | 5 | 5 | **5** | Lab CWV now mobile+desktop, median of 3. Cap: field CWV/INP `FIELD_DATA_UNAVAILABLE`. |
| SEO | 5 | 5 | **5** | Unchanged; 164 assertions green; deeper SEO scorecard stays 78/100. |
| Accessibility | 5 | 4 | **4** | +live-region announcements + no-dialog guard. Formal WCAG 2.2 AA still external, which caps the category. |
| **TOTAL** | **100** | **87** | **89** | Internal software evidence only. |

### Two separate assessments (required by the brief)

1. **Internal software engineering quality: 89/100.** Evidence in this report,
   reproducible from the repository.
2. **Independent financial, legal and operational readiness: NOT VERIFIED.**
   Not scored as a number; cannot be raised by internal tests. Open: legal
   classification, custody/key management, double-entry accounting,
   reconciliation, privacy, AML/KYC, penetration test, on-chain settlement
   review, formal WCAG audit, independent auth review (XR-01...XR-11).

**100/100 is deliberately not awarded.**

---

## 7. Remaining blockers (honest)

| ID | Blocker | Status |
|---|---|---|
| ISS-01 / XR-* | 6 high advisories (upstream zod/Prisma majors) | `BLOCKED` (upstream) / controls `RESOLVED_AND_VERIFIED`; isolated experiments done |
| XR-01...XR-09 | Accounting, custody, legal, privacy, AML, pen-test, on-chain | `EXTERNAL_REVIEW_REQUIRED` |
| XR-10 | Formal WCAG 2.2 AA certification | `EXTERNAL_REVIEW_REQUIRED` |
| XR-11 | Independent review of custom auth/session/2FA | `EXTERNAL_REVIEW_REQUIRED` |
| ISS-03 | Production `_prisma_migrations` baseline not stamped | `PARTIALLY_RESOLVED` (mechanics tested) |
| ISS-05 / R-25 | No external error tracker/alerting | `BLOCKED` (authorisation) |
| ISS-12 / R-23 | No remote CI | `PARTIALLY_RESOLVED` (local git + verify gate) |
| R-21 | Round-3 deploy despite restriction | `PARTIALLY_RESOLVED` (manual-only workflow; gate still needed) |
| ISS-08 | Field CWV / INP | `FIELD_DATA_UNAVAILABLE` |

## 8. Explicit non-claims

- No "certified", "audited", "pen-tested", "WCAG-compliant", "unhackable" or
  uptime guarantee.
- No field Core Web Vitals or INP claim — **`FIELD_DATA_UNAVAILABLE`**.
- No invented merchants, volume, reviews, rankings, partnerships or uptime.
- No claim that legal, custody, accounting or AML obligations are satisfied.
- No claim that 89/100 means production-ready.

---

## Deployment Status

- **Deployed this round?** **NO.**
- **Target (unchanged, not used this round):** Cloudflare Workers via OpenNext —
  worker `cryptopay`, account `913aeea009c2973606d487abc57d6f68`.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Rollback target (if ever needed):** `e5bb3b26-d731-4683-a9a3-49fb431c7dd7`.
- **Local vs live:** **local is ahead** — Round-5 changes are undeployed.
- **Pending production actions:** none performed or scheduled; the only pending
  data action is stamping the migration baseline in an approved maintenance
  window.
- **Production DB:** **not modified.**
- **Live financial operations:** **none.**
- **Rollback pointer:** `docs/deployment/ROLLBACK_PLAN.md`.