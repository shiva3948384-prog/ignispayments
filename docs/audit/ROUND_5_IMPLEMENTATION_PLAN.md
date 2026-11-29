# IgnisPayments — Round 5 Implementation Plan

**Round:** 5 — final technical hardening, dependency security & release safety
**Date:** 2026-11-29
**Mode:** isolated hardening round. **No production deployment, no production
database change, no live financial operation.**

**Status vocabulary:** `RESOLVED_AND_VERIFIED` · `IMPLEMENTED` ·
`PARTIALLY_RESOLVED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED` ·
`FIELD_DATA_UNAVAILABLE` · `DEFERRED`.

This plan is built from a **re-verification** of the repository and the saved
artifacts, not from the previous reports alone. Every item below was observed in
the working tree during Round 5 Task 1.

---

## 0. Baseline re-verified before any change

| Gate | Observed at Round-5 start | Evidence |
|---|---|---|
| TypeScript | clean | `npx tsc --noEmit` |
| Unit/integration suite | 16 files / 729 assertions | `npm test` |
| Browser E2E | 213 assertions | `.e2e/browser-results.json` |
| Real PostgreSQL | 43 checks | `.e2e/e2e-summary.json` / `postgres-integration.mjs` |
| SEO | 164 assertions | `npm run seo-test` |
| API contract | 76 assertions | `npm run contract-test` |
| SQLite migration | 39 assertions | `npm run migration-test` |
| Lighthouse | 8 pages, 4 categories = 100 | `.e2e/lighthouse/summary.json` |
| Dependency advisories | 6 high / 0 moderate / 0 critical | `npm audit --json` |
| Live Worker version | `6976cdda-32bf-4670-be49-abfad6673149` | deployment docs |

The saved artifacts are internally consistent with the reports. They were still
re-run in Round 5 (Task 16) rather than accepted.

---

## 1. New findings discovered in Round 5 Task 1

These are issues the previous reports did **not** list.

| ID | Area | Finding | Severity | Evidence |
|---|---|---|---|---|
| R5-F01 | Release safety | `.github/workflows/deploy-cloudflare.yml` deploys on **every push to `main`** when `CLOUDFLARE_API_TOKEN` is present. A push could therefore auto-deploy without a human gate — exactly the Round-3 failure mode, automated. | **HIGH** | workflow file, `on: push: branches: [main]` + `npx wrangler deploy` |
| R5-F02 | Environment isolation | `.env` in the working folder contains a **production Supabase `DATABASE_URL`**, a **mainnet `WALLET_MNEMONIC`**, `APP_SECRET` and a Supabase **service-role key**. Node does not auto-load it in tests, but nothing stops a new script from doing so, and `next start`/`next dev` *do* load it. No programmatic guard exists. | **HIGH** | `.env` key list, `.gitignore` has `.env` but no runtime guard |
| R5-F03 | Test isolation | `scripts/e2e-run.mjs` strips production env for the server and seed, but the strip list is local to that file and can drift; there is no shared, tested isolation helper. | MEDIUM | `e2e-run.mjs` `baseEnv()` |
| R5-F04 | Version control | No `.git`; `.e2e/` artifacts (synthetic DB, logs, browser results), `.open-next/`, `.wrangler/` are not all ignored. No local quality gate command. | MEDIUM | `git rev-parse` fails; `.gitignore` contents |
| R5-F05 | Dependencies | 6 high advisories remain; `zod` and `@ton/ton` have **no** safe fix (`fixAvailable: false`), Prisma chain requires a major. No isolated compatibility assessment has actually been executed for zod 4 or Prisma 7. | HIGH | `npm audit --json` |
| R5-F06 | Rate limiting | No **HTTP-level** 429 test. Only decision-level unit tests exist. | MEDIUM | no such script in `scripts/` |
| R5-F07 | CSP | `style-src` still allows `'unsafe-inline'`; the `style-src-attr` split was never tried. | LOW | `next.config.mjs` |
| R5-F08 | Observability | Redaction regex does not cover several credential classes (`otp`, `seed`, `credential`, `ssn`, `passport`, payment-card fields). No test asserts them. | LOW | `src/lib/log.ts` `REDACT_KEY` |
| R5-F09 | Database | Baseline **stamping** (`_prisma_migrations`) is not exercised even in the isolated Postgres test; drift detection is not tested. | MEDIUM | `postgres-integration.mjs` |
| R5-F10 | Rollback | The rollback plan does not distinguish current production / previous production / local R4 / local R5 / candidate / historical versions. | LOW | `ROLLBACK_PLAN.md` |
| R5-F11 | Performance | Lighthouse ran once, mobile only; no median-of-N and no desktop profile. Reproducibility is asserted, not shown. | LOW | `lighthouse-run.mjs` |
| R5-F12 | Accessibility | Dialog focus behaviour and form-validation announcements are claimed but not asserted; no in-page dialog may exist. | LOW | `e2e-browser.mjs` |
| R5-F13 | Code quality | A client `fetch().then()` chain has no `.catch()` (`dashboard/wallets`); a stray empty nested `cryptopay/cryptopay/public` directory remains. | LOW | source scan |

## 2. Carried-over issues (from `ROUND_4_REMAINING_ISSUES.md`)

| ID | Issue | Residual severity | Round-5 intent |
|---|---|---|---|
| ISS-01 / R5-F05 | 6 high dependency advisories | Medium (no reachable path) | Execute a real isolated compatibility assessment; keep upgrades out of the app |
| ISS-02 | Custom auth stack lacks independent review | High | Add regression tests only; keep `EXTERNAL_REVIEW_REQUIRED` |
| ISS-03 / R5-F09 | Prod migration baseline not stamped | Medium | Test stamping/drift in the isolated cluster; do not touch prod |
| ISS-04 / R5-F07 | CSP `unsafe-inline` | Low–Medium | Try the `style-src` split; revert if it breaks rendering |
| ISS-05 | No external error tracker | Medium | Redaction hardening + adapter interface; do not activate a service |
| ISS-06 | Rate-limit fallback is per-instance | Low | Prove HTTP-level shared-store behaviour with a controlled store double |
| ISS-07 | Formal WCAG not certified | Medium | Re-run axe/Lighthouse; keep XR-10 open |
| ISS-08 | No field CWV/INP | Low | Measure lab interaction; mark field data `FIELD_DATA_UNAVAILABLE` |
| ISS-09 | Off-page SEO not done | Info | Keep blocked by scope |
| ISS-10 | Custody/ledger/AML/pen-test/on-chain | High | Keep XR-01...XR-09 open |
| ISS-11 | Single-operator payouts | Medium | Documented only |
| ISS-12 / R5-F04 | No CI/version control | Medium | Local-only git + local verify gate + manual deploy workflow |
| ISS-13 / R5-F01 | Round-3 deploy despite restriction | High (process) | Disable automatic deploy trigger; document |

## 3. Classification summary

| Class | Items |
|---|---|
| **CRITICAL** | none observed after controls |
| **HIGH** | R5-F01 (auto-deploy), R5-F02 (prod secrets on disk / no guard), ISS-02, ISS-10 |
| **MEDIUM** | R5-F03, R5-F04, R5-F05, R5-F06, R5-F09, ISS-03, ISS-05, ISS-07, ISS-11, ISS-12 |
| **LOW** | R5-F07...R5-F13, ISS-06, ISS-08 |
| **EXTERNAL_REVIEW_REQUIRED** | XR-01...XR-11 (unchanged, authoritative) |

## 4. Authorized implementation order

1. **Task 2** — isolation guards (`scripts/lib/isolation.mjs`), `.gitignore`
   hardening, disable the automatic deploy trigger, isolation report + test.
2. **Task 3** — isolated zod-4 and Prisma-7 compatibility assessments; safe
   in-range updates only; update dependency review.
3. **Task 4** — HTTP-level rate-limit E2E with a controlled shared-store double,
   two app instances, concurrency, failure and recovery; report.
4. **Task 5** — auth regression additions (cookie attributes, session isolation,
   recovery-hash storage, redaction); keep XR-11 open.
5. **Task 6** — CSP: attempt `style-src` split; keep only if the browser suite
   shows zero violations and unchanged rendering.
6. **Task 7** — redaction coverage + adapter interface; no external service.
7. **Task 8** — local-only git init + hardened ignore rules + `npm run verify`
   + manual-only deploy workflow; guide.
8. **Task 9** — Postgres baseline stamping / drift / restore checks in the
   isolated cluster; update strategy.
9. **Task 10** — rollback version taxonomy + compatibility matrix.
10. **Task 11/12** — Lighthouse median-of-3 mobile + desktop; lab CWV +
    interaction responsiveness; `FIELD_DATA_UNAVAILABLE` for INP.
11. **Task 13/14** — accessibility and SEO regression; keep XR-10 open.
12. **Task 15** — code-quality fixes (unhandled promise, dead directory).
13. **Task 16** — full regression.
14. **Tasks 17–19** — register, scorecard, final documentation.

## 4.1 Task status (as executed)

| Task | Deliverable | Status | Evidence |
|---|---|---|---|
| 1 | Re-verified baseline + issue inventory | **DONE** | this document §0–§3 |
| 2 | Isolation guard + ignore hardening + deploy trigger disabled | **DONE** | `scripts/lib/isolation.mjs`, `scripts/isolation-test.mjs` (42; expanded to 58 in Round 6), `docs/testing/ENVIRONMENT_ISOLATION_REPORT.md` |
| 3 | Isolated zod-4 / Prisma-7 assessment | **DONE** | `FINAL_DEPENDENCY_REVIEW.md` §9–§10 (repo deps unchanged) |
| 4 | HTTP-level rate-limit E2E | **DONE** | `scripts/ratelimit-http-e2e.mjs` (25/25), `docs/testing/RATE_LIMIT_HTTP_E2E_REPORT.md` |
| 5 | Auth regression additions | **DONE** | `auth-test.ts` extensions; `verify`/`resend-verification` use shared limiter |
| 6 | CSP `style-src` split | **DONE** | `next.config.mjs`; browser suite asserts policy + 0 violations |
| 7 | Redaction + adapter seam | **DONE** | `src/lib/error-tracker.ts` + tests; `ERROR_TRACKING_REQUIREMENTS.md` §3.1 |
| 8 | Local git + verify gate + manual deploy | **DONE** | local-only `.git`, `deploy-cloudflare.yml` manual-only, `VERSION_CONTROL_AND_CI_GUIDE.md` |
| 9 | Postgres stamp/drift checks | **DONE** | `postgres-integration.mjs` (51/51); `MIGRATION_STRATEGY.md` §6.1 |
| 10 | Rollback taxonomy + compatibility matrix | **DONE** | `ROLLBACK_PLAN.md` §1.1–§1.2 |
| 11/12 | Lighthouse median-of-3 mobile+desktop, lab CWV | **DONE** | `LIGHTHOUSE_REPORT.md` §7; INP `FIELD_DATA_UNAVAILABLE` |
| 13 | Accessibility regression | **DONE** | `role="alert"`/`status` + assertions; `ACCESSIBILITY_REPORT.md` |
| 14 | SEO regression + denominator note | **DONE** | `FINAL_SEO_REPORT.md` §8.1; suite stays 164; XR-10 open |
| 15 | Code-quality fixes | **DONE** | wallets `fetch().catch`, handled CAPTCHA PoW promise, dead dir removed, tsconfig `incremental:false`, `typecheck` uses `--stack-size=8192` |
| 16 | Full regression | **DONE** | `npm run verify` + browser (217) + Lighthouse (16) |
| 17 | External-review register kept open | **DONE** | `EXTERNAL_REVIEW_REGISTER.md` (XR-01...XR-11 unchanged) |
| 18 | Scorecard | **DONE** | R4 87 → **R5 89** (`FINAL_AUDIT_REPORT.md` §5) |
| 19 | Final documentation | **DONE** | `ROUND_5_FINAL_REPORT.md` + register/checklist/tracker updates |


## 5. Out of scope (must not be done)

- No `npm run cf:deploy`, no `wrangler deploy`, no Worker upload.
- No production database write, no `_prisma_migrations` stamp on production.
- No live payment/payout/withdrawal/sweep/swap/refund/settlement.
- No wallet key/mnemonic access for real funds; the only mnemonic used is the
  public BIP39 test vector inside the isolated E2E environment.
- No remote git repository, no push, no CI activation against production.
- No backlink/promotional/SEO campaign work.

---

## Deployment Status

- **Deployed this round?** **NO** (planning document).
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.