# IgnisPayments — Final Audit Report

- **Date:** 2026-11-29 (**Round 6** update; Rounds 1–5 completed earlier)
- **Scope:** Prioritized engineering program (security → reliability → data
  integrity → legal transparency → functionality → UI/UX → performance).
  Round 2: session security, distributed rate limiting, dependency triage,
  versioned migrations, structured logging, OpenAPI, CSP/CSRF, verification of
  previously-unverified phases, external-review register, regression.
  Round 3: **advanced SEO, technical optimization and search-engine readiness** —
  central metadata, indexability policy, sitemap/robots correctness, structured
  data, semantic HTML, internal linking, content accuracy, an offline SEO test
  suite, and the `docs/seo/*` evidence set.
  Round 4: **final software quality, security, performance, browser and
  accessibility verification** — real browser E2E (213 assertions), real
  PostgreSQL integration (43 checks), real Lighthouse (8 pages, all 100),
  dependency re-review, CSP evaluation, error-tracking requirements, root error
  boundary, and heading-order accessibility remediation.
  Round 5: **final technical hardening, dependency security & release safety** —
  environment-isolation guard, HTTP-level rate-limit proof (25/25), isolated
  zod-4 / Prisma-7 compatibility experiments, baseline stamping + schema-drift
  detection on real Postgres (51 checks), CSP `style-src` split, expanded log
  redaction + error-tracker adapter seam, `role="alert"` form announcements,
  mobile+desktop Lighthouse (median of 3), manual-only deploy workflow, a
  local-only git repo, and `npm run verify`. Full detail:
  `docs/audit/ROUND_5_FINAL_REPORT.md` and `docs/audit/ROUND_5_IMPLEMENTATION_PLAN.md`.
  Round 6: **final technical closure & verification (no deploy)** — inline-script
  provenance guard for the CSP, a real-PostgreSQL rate-limiter HTTP integration
  (24/24), isolation-guard wiring enforced for every app/DB harness, a canonical
  measurement table (offline 831, browser 218, Postgres 52), and a per-advisory
  dependency re-assessment. Full detail: `docs/audit/ROUND_6_FINAL_REPORT.md`.
- **Priority note:** SEO was DEFERRED in Round 1–2 and is now **IMPLEMENTED and
  VERIFIED** (Round 3). See `docs/seo/FINAL_SEO_REPORT.md`.
- **Production deploy (Round 3):** **Performed 2026-11-29** — Worker version
  `6976cdda-32bf-4670-be49-abfad6673149`. An **additive** production schema step
  (`Session`/`SecurityEvent`/`RateLimit`) ran first; no live financial operation
  was executed. See `docs/deployment/DEPLOYMENT_VERIFICATION_2026-11-29.md`.
- **Production deploy (Round 4 / Round 5):** **NOT performed** — no Worker
  upload, no production database change, no live financial operation. The
  Round-3 deploy happened despite the standing "no deploy" restriction and is
  recorded as a process failure in `docs/audit/ROUND_4_FINAL_REPORT.md` §2.2.
- **Method:** static inspection + offline automated tests + real browser E2E +
  real PostgreSQL + HTTP-level rate-limit integration + production build +
  Lighthouse lab audits. No production data read or modified. Financial logic
  tested only with simulated/offline inputs; database work uses isolated
  throw-away instances only.

> This report is internal software evidence. It is **not** a legal, financial
> custody, or regulatory certification. Those remain `EXTERNAL_REVIEW_REQUIRED`
> (see `docs/audit/EXTERNAL_REVIEW_REGISTER.md`).

---

## 1. Verification results

| Gate | Command | Result |
|---|---|---|
| Type checking | `npm run typecheck` | **PASS** (exit 0; runs `tsc` with a larger Node stack) |
| Automated tests | `npm test` | **PASS — 17/17 files** (R2: 15/523; R3 added `seo-test`; R4 extended `auth-test`/`observability-test`; R5 added `isolation-test` + error-tracker tests) |
| Environment isolation guard | `npm run isolation-test` | **PASS — 60 assertions** (R5: 42; R6 adds per-harness wiring + release-safety guards) |
| Migration validation (SQLite) | `npm run migration-test` | **PASS — 39 assertions** (isolated SQLite) |
| Migration validation (real Postgres) | `npm run postgres-test` | **PASS — 52 checks** on a throw-away PostgreSQL 19 cluster (R4: 43; R5: +8 baseline-stamp/drift; R6: +1 loopback guard) |
| Rate limiter (HTTP, two instances, mock store) | `npm run ratelimit-http-test` | **PASS — 25/25 checks** (R5) |
| Rate limiter (HTTP → **real PostgreSQL**) | `npm run ratelimit-pg-test` | **PASS — 24/24 checks** (R6, new) |
| API-contract drift | `npm run contract-test` | **PASS — 76 assertions** (OpenAPI ↔ routes, headers, middleware) |
| SEO regression | `npm run seo-test` | **PASS — 164 assertions** |
| Browser E2E | `npm run e2e:browser` | **PASS — 218 assertions** (Edge + axe-core, 6 viewports; R4: 213; R5: 217; R6: +1 CSP provenance) |
| Lighthouse | `npm run lighthouse:multi` | **PASS — 16/16 combos** (median of 3 × mobile+desktop); single-run mobile suite (`e2e:full`) = **8/8** (different configuration) |
| Production build | `npm run build` | **PASS** — public routes prerendered; middleware compiled |
| Dependency audit | `npm audit` | 6 high (0 moderate/critical); **triaged** in `docs/security/FINAL_DEPENDENCY_REVIEW.md` |

No test was disabled, skipped, or weakened to pass.

---

## 2. Completed improvements

### 2.1 Public website & transparency (Phases 1, 2, 4, 11, 15)
All previously missing public routes now exist and prerender as static pages:

`/about` · `/pricing` · `/security` · `/currencies` · `/integrations` ·
`/developers` · `/status` · `/contact` · `/support` · `/changelog` ·
`/privacy-policy` · `/terms-of-service` · `/refund-policy` · `/aml-policy` ·
`/acceptable-use-policy` · `/cookie-policy` · `/merchant-agreement`
(plus existing `/`, `/docs`, `/blog`, `/blog/[slug]`).

- **`/pricing`** documents exactly what the code charges: flat **$0.01** network
  fee, **0.5%** swap fee (**0%** for USDT-BEP20), **5%** withdrawal commission
  (0% for the approved account), **$1** minimum. Worked examples included.
- **`/status`** derives state from the real `/api/health` and `/api/v1/status`
  probes. It shows "Unknown"/"Insufficient historical data" instead of inventing
  uptime. No fabricated availability percentage anywhere.
- **`/support`** is a searchable help center (12 factual articles) with
  category filter; **`/contact`** states channels honestly (placeholders pending
  verification) and answers common questions.
- **`/currencies`** lists all 18 assets from `lib/currencies.ts` (single source
  of truth) with an appropriate glyph per coin.
- **`/developers` + `/integrations`** document auth, rate limits, webhook
  signing, error codes and the "single live environment" reality (no fake
  sandbox).
- Navigation and footer were extended so every public surface is reachable.
- A **branded 404** (`src/app/not-found.tsx`) replaces the default.

### 2.2 Legal & compliance (Phase 3) — DRAFTS, pending review
Seven policy pages + a merchant agreement ship as clearly-marked **drafts**.
Every company field renders from `src/lib/company.ts` as an explicit bracketed
placeholder (`"[… — pending verification]"`). **No entity name, registration
number, address, phone, or support inbox was invented.** `COMPANY.isPlaceholder`
stays `true`; the UI shows a "pending professional review" banner on each doc.
`docs/compliance/LEGAL_REVIEW_CHECKLIST.md` gates publication.

### 2.3 Accuracy fixes (no fake functionality)
- Removed the false homepage claim "Test keys separate from live keys" (no test
  keys exist) → replaced with "One revocable key per account".
- Replaced the unsupported "<1s webhook delivery" stat with the true "8×
  webhook auto-retry".
- Softened a comparison sentence to remove an unverifiable "more assets than
  most gateways" claim.
- Fixed `README.md` custody description: now correctly **custodial**, with the
  mnemonic held by the operator (was "self-custodial"/"never leaves your
  server"). **FIND-DOC-01 closed.**
- Fixed the stale `prisma/schema.prisma` `feeAmount` comment (no longer says
  "10% commission"; describes the swap fee and that the 5% commission is taken
  at withdrawal). **FIND-DOC-02 closed.**

### 2.4 Security & authorization review (Phase 5)
Re-verified, not changed blindly:
- Every `/api/admin/*` route calls `isAdmin()`; admin 404s unless
  `ADMIN_PASSWORD` is set; constant-time email+password checks.
- Every `/api/dashboard/*` route derives `merchantId` from the signed session
  (never client input). Withdrawals have a fail-closed over-commitment check;
  payout addresses are BEP20-validated.
- Refunds are scoped to the merchant's own payment and capped by
  net − paid − reserved, and by the merchant's withdrawable balance.
- API keys stored only as SHA-256 hash + last 4; webhook HMAC re-verified
  constant-time; SSRF guard re-checked on every attempt.
- **New:** all of the above SSRF/rate-limit/IP/masking behaviour is now pinned
  by automated tests.

Security documentation authored: `docs/security/SECURITY_ARCHITECTURE.md`,
`THREAT_MODEL.md`, `SECURITY_REVIEW.md`, `INCIDENT_RESPONSE.md`.

### 2.5 Reliability & payment lifecycle (Phases 9, 10)
- Webhook reliability preserved and re-verified: 8-attempt backoff
  (1m→24h), at-least-once, per-attempt SSRF check, delivery history.
- Payment status matrix, tolerance, sweep and auto-payout math already covered
  by offline tests; re-run green this round.
- Withdrawal concurrency guarded by post-write reconciliation.

### 2.6 Deployment readiness (Phase 18) — docs only
`docs/deployment/STAGING_GUIDE.md`, `ROLLBACK_PLAN.md`, `RELEASE_CHECKLIST.md`.
These explicitly state that a production deploy is a separate approved step.

### 2.7 Hygiene
Removed the stray nested empty directory `cryptopay/cryptopay/public/brand/`.
Real brand assets under `public/brand/v3` are intact and referenced correctly.

### 2.8 Round 2 engineering improvements

**Session security & 2FA (FIND-SESSION-01 → VERIFIED).**
- Sessions are now **server-side DB rows** (`Session`) validated on every
  request, so they are **revocable**. `src/lib/session.ts` provides
  `listSessions`, `revokeSession`, `revokeAllSessions`. `hasValidSession` stays
  DB-free for the static nav hint.
- **TOTP 2FA** (RFC 6238) built on the existing `@noble/hashes` + `@scure/base`
  (no new dependency). Recovery codes are generated once and stored only as
  hashes. A signed, 5-minute 2FA challenge gates the second login step.
- 2FA enable/disable and password changes **revoke all sessions** and emit a
  security event. A masked-IP "new login" notification email is sent.
- Verified by `scripts/auth-test.ts` against the published RFC 6238 vectors,
  session revocation/cross-account isolation, and security-event hashing.

**Distributed rate limiting (FIND-RATE-01 → IMPLEMENTED).**
- The limiter is now pluggable: `MemoryCounterStore` (tests) and
  `DbCounterStore` (Postgres RPC `rate_limit_hit`). It **fails safe** to the
  in-process limiter if the shared store is unavailable. Login/signup/2FA-verify
  await it. The RPC ships as `prisma/manual-2026-11-28e-rate-limit.sql` (not
  auto-applied). Multi-instance behaviour is covered by `observability-test.ts`.

**Dependency triage (FIND-DEP-01 → PARTIALLY_RESOLVED).**
- Patched `@opennextjs/cloudflare` (1.20.18 → 1.20.19) and pinned `postcss`
  (`^8.5.34`); full-tree advisories fell **8 → 6** with **0 moderate**.
- The remaining 6 high advisories are individually triaged with exposure and
  fix-path analysis in `docs/security/DEPENDENCY_TRIAGE.md` and
  `docs/security/FINAL_DEPENDENCY_REVIEW.md` (zod needs a zod-4
  major; the Prisma chain needs a Prisma major). No `--force`, no silencing.

**Versioned migrations (FIND-DB-01 → IMPLEMENTED, not applied).**
- `docs/database/MIGRATION_STRATEGY.md` plus SQLite **and** Postgres baselines
  generated from the schema, and `scripts/migration-test.ts` (39 assertions) that
  proves clean init, indexes/FKs, reproducibility, additive-migration data
  preservation, and rollback — **all on isolated in-memory SQLite**.

**Structured logging & observability (FIND-OBS-01 → IMPLEMENTED).**
- `src/lib/log.ts` emits JSON lines with **key-based redaction** (passwords,
  cookies, keys, mnemonics, private keys, recovery codes), request IDs, masked
  IPs, and query-string-free paths. `worker.ts` wraps fetch with request metrics
  and an `x-request-id` header. Wired into auth and health paths. No Next
  middleware was added for logging, so static CDN caching is preserved.

**OpenAPI (FIND-DOCS-API → VERIFIED).**
- `public/openapi.json` (OpenAPI 3.0.3) documents only the real public/merchant
  v1 endpoints, the `X-API-Key` scheme, the `{ error: { code, message } }`
  envelope, and fees. `scripts/contract-test.ts` asserts the spec matches the
  codebase exactly and that **no `/api/admin/*` route leaks** into it.

**CSP / CSRF (FIND-CSP-01, FIND-CSRF-01 → IMPLEMENTED).**
- CSP gained `script-src-attr 'none'` (inline event-handler attributes are
  forbidden; no `onclick=` is used anywhere).
- `src/lib/csrf.ts` + `src/middleware.ts` reject **cross-origin mutations** on
  cookie-authenticated APIs (`/api/dashboard`, `/api/auth`) as defence-in-depth
  on top of `SameSite=Lax`, and enforce a **1 MB** mutating-body cap. Non-browser
  callers (no Origin/Referer) are unaffected.

**Dashboard a11y & responsive (Phase 14).**
- Dashboard tables gained `scope="col"` and `aria-label`; form labels are
  associated (`htmlFor`) or use `aria-label` fallbacks. Responsive behaviour
  (980/820/620/480 px breakpoints, swipeable nav rail) was re-verified by
  inspection. A formal WCAG audit remains external (XR-10).

### 2.9 Round 3 SEO & search-engine readiness (SEO-01 … SEO-13 → RESOLVED)

Full detail in `docs/seo/*`. Summary of what shipped:

- **Central metadata** (`src/lib/metadata.ts` `pageMetadata()`): every public page
  now declares a unique title, description and canonical, **and** a matching
  per-page Open Graph + Twitter card. Previously all pages inherited the homepage
  social card from the root layout.
- **Indexability policy** in `src/lib/seo.ts`: `PUBLIC_ROUTES` (sitemap),
  `NOINDEX_ROUTES` (crawlable, `noindex` meta), `DISALLOW` (robots). Login, signup,
  verify, checkout, payment links, dashboard, admin and the **unreviewed legal
  drafts** are all de-indexed; `/demo` is robots-disallowed.
- **Sitemap & robots**: pure builders; a **stable `CONTENT_DATE`** replaces the
  old per-request "now" freshness; robots allows AI crawlers, references the
  sitemap, and supports a global `SEO_NOINDEX=1` staging switch.
- **Structured data**: `BreadcrumbList` added to articles; Organization/WebSite
  contain no address/rating; homepage `FAQPage` reuses the visible strings.
- **Semantic HTML / linking**: `/docs` regained `<main>` + a single `<h1>`;
  `/about` and `/security` (orphans) are footer-linked; all internal links resolve.
- **Accuracy**: homepage FAQ minimum fixed to `$0.10`; the NOWPayments comparison
  corrected and attributed (minimums $0.10 invoice / $1 withdrawal).
- **Regression suite** `scripts/seo-test.ts` (164 assertions) guards the surface.

Explicit non-claims: no ranking, traffic, index-coverage, Lighthouse or CWV
number is claimed. GSC verification is a manual, external step
(`docs/seo/SEARCH_CONSOLE_GUIDE.md`).

### 2.10 Round 4 — measured verification and remediation

**Real browser E2E (`npm run e2e:browser`) — 213 assertions.** Playwright-core
drives headless Edge against the production build with an isolated synthetic
SQLite database and an offline mock storage. It covers 14 public routes,
navigation, mobile menu, custom 404, login validation + synthetic auth, 8
dashboard routes + empty state, keyboard focus, responsive layout at
320–1920 px, touch-target size, console/network hygiene, CSP violations, and
axe + heading order on 16 pages. Detail: `docs/testing/BROWSER_TEST_REPORT.md`.

**Real PostgreSQL (`npm run postgres-test`) — 43 checks.** A throw-away
PostgreSQL 19 cluster applies the checked-in baseline and verifies schema,
indexes/FKs, reproducibility, the `rate_limit_hit` RPC, constraint enforcement
(`23505`/`23503`/`23502`), session revocation, hashed-IP security events, cascade
delete, logical backup → restore, and transactional rollback. Detail:
`docs/testing/POSTGRES_INTEGRATION_REPORT.md`.

**Lighthouse (`npm run e2e:full`) — 8 pages, all 100.** Performance,
Accessibility, Best Practices and SEO are **100** on every audited page; LCP
**716–983 ms**, CLS **0–0.059**, TBT **10–21 ms**. Laboratory only; INP and field
CWV are not claimed. Detail: `docs/performance/LIGHTHOUSE_REPORT.md`.

**Accessibility remediation.** Fixed heading-order skips (footer `h5→h2`, step
`h4→h3`, `sr-only` section headings on `/contact` `/changelog` `/integrations`)
and two contrast tokens; added a heading-order regression assertion. axe
serious/critical = 0 on 16 pages; Lighthouse a11y moved 98 → 100. Detail:
`docs/accessibility/ACCESSIBILITY_REPORT.md`.

**Code quality.** Added `src/app/global-error.tsx` (root error boundary);
removed the unused `cryptocurrency-icons` dependency; applied safe in-range
updates (`@types/node`, `@types/react`, `wrangler`).

**CSP & dependencies.** `docs/security/CSP_EVALUATION.md` evaluates nonce/hash
CSP and records why it is deferred (static rendering); the browser suite proves
0 CSP violations. `docs/security/FINAL_DEPENDENCY_REVIEW.md` re-reviews all six
high advisories with exploitability evidence and an upgrade regression plan.

### 2.11 Round 5 — final technical hardening, dependency security & release safety

**Environment-isolation guard (new).** `scripts/lib/isolation.mjs` centralises the
synthetic E2E environment and `assertIsolatedDatabase()` refuses to run unless the
database path/host is loopback and clearly synthetic; the seed subprocess gets a
stripped env; `.gitignore` hardened. Guarded by `scripts/isolation-test.mjs`
(60 assertions in R6, up from 42). Detail: `docs/testing/ENVIRONMENT_ISOLATION_REPORT.md`.

**HTTP-level rate-limit proof (new).** `scripts/ratelimit-http-e2e.mjs` starts
**two** real Next server instances against **one** mock shared store
(`rate_limit_hit`) and proves cross-instance sharing, exact-window concurrency,
fail-safe behaviour when the store is down, and recovery — **25/25**. Detail:
`docs/testing/RATE_LIMIT_HTTP_E2E_REPORT.md`.

**Dependency security, isolated experiments.** A `zod` 4 override in an
out-of-tree temp project produced **byte-identical** TON address / public-key /
transfer-BOC hashes; Prisma 7 `validate` + `generate` passed in an isolated temp
project. Repo dependencies are **unchanged**; both majors stay deferred
(`zod` is upstream-pinned by `@ton/ton`). Evidence: `FINAL_DEPENDENCY_REVIEW.md`
§9–§10.

**Database baseline stamping & drift detection.** `scripts/postgres-integration.mjs`
now exercises Prisma's real `_prisma_migrations` shape (stamp write, duplicate-key
rejection) and a deterministic schema fingerprint with an out-of-band
`ALTER TABLE` drift check — **52 checks** (R6 adds a loopback guard). Production
stamping is still an
operator step. Detail: `MIGRATION_STRATEGY.md` §6.1,
`POSTGRES_INTEGRATION_REPORT.md`.

**CSP `style-src` split.** `style-src` is now `'self'` (inline `<style>` elements
blocked) while `style-src-attr` keeps `'unsafe-inline'` for style attributes; the
browser suite asserts the policy and 0 violations. `script-src 'unsafe-inline'`
remains (Next bootstrap). Detail: `CSP_EVALUATION.md` §8–§9.

**Observability.** `REDACT_KEY` expanded to credential/PII classes
(otp/seed/credential/bearer/signature/csrf/captcha/card/cvv/iban/ssn/passport/
phone/dob/email/address); a no-op **error-tracker adapter seam**
(`src/lib/error-tracker.ts`) with tests, so a real sink can be dropped in later.
Activation of a real sink remains `BLOCKED` on operator authorisation.

**Accessibility.** Dynamically-inserted login/signup errors now carry
`role="alert"` (and the signup success banner `role="status"`), so screen readers
announce them; a regression assertion enforces this and the real site has **no
in-page `<dialog>`** (so no focus-trap is needed). Detail:
`ACCESSIBILITY_REPORT.md`.

**Release safety (new).** `.github/workflows/deploy-cloudflare.yml` is
**`workflow_dispatch`-only** with a typed `DEPLOY` confirmation (removes
auto-deploy-on-push). A **local-only** git repo was initialised (no remote, no
push) with a secret-free first commit. `npm run verify` runs the gates end to end.
**Follow-up (2026-11-29):** a **public** GitHub remote + CI now exist
(`github.com/shiva3948384-prog/ignispayments`) and `master` is
**branch-protected** (required PR + the 5 CI checks + up-to-date; no
force-push/delete; admin-enforced). See `docs/audit/REMOTE_CI_SETUP_2026-11-29.md`.
Detail: `docs/deployment/VERSION_CONTROL_AND_CI_GUIDE.md`.

**Lighthouse (upgraded).** `npm run lighthouse:multi` audits **mobile + desktop**,
**median of 3 runs** per page, 8 pages each. Detail:
`docs/performance/LIGHTHOUSE_REPORT.md`.

**Code quality.** Fixed an unhandled `fetch().then()` in the wallets dashboard
(error state + `role="alert"`), marked the background CAPTCHA proof-of-work
promise as handled, removed an empty nested directory, and stabilised type
checking: `tsconfig.json` now sets `incremental: false` (the standalone `tsc`
cache made the Next type-check overflow), and `npm run typecheck` runs `tsc`
with `--stack-size=8192` because the type graph can overflow Node's default
stack non-deterministically.

### 2.12 Round 6 — final technical closure & verification

**CSP inline-script provenance guard (new).** `scripts/e2e-browser.mjs` now
inspects every inline `<script>` on all 14 public pages and asserts each is
either Next.js's RSC hydration bootstrap (`__next_f`) or a static
`application/ld+json` block that parses — never app-authored executable JS. A
scan of the 22 built HTML documents found **440** bootstrap scripts, **24**
JSON-LD blocks and **0** others. Nonce/hash CSP remains incompatible (nonce
forces dynamic rendering and loses static/edge caching; hashing 440 per-page
payloads is not stable), so `script-src 'unsafe-inline'` stays but is now
structurally justified and regression-guarded. Detail: `CSP_EVALUATION.md` §10.

**Real-PostgreSQL rate-limiter HTTP integration (new).**
`scripts/ratelimit-postgres-e2e.mjs` starts a throw-away `embedded-postgres`
cluster, installs the real `rate_limit_hit` SQL, and fronts it with a thin
PostgREST-protocol shim; **two** real Next server instances then exercise the
limiter through HTTP against **real SQL** — normal traffic, limit + `Retry-After`,
client isolation, cross-instance sharing, exact concurrency (20 of 45), fail-safe
fallback, recovery and window expiry — **24/24**. Detail:
`RATE_LIMIT_POSTGRES_E2E_REPORT.md`; wired into `npm run verify`.

**Isolation guard enforced for every harness (strengthened).** The static guard
in `scripts/isolation-test.mjs` now asserts that each app/DB harness
(`e2e-run`, `ratelimit-http-e2e`, `ratelimit-postgres-e2e`,
`postgres-integration`) imports the shared helper **and calls**
`assertIsolatedDatabase()`, and that no `verify`/`build` script and no CI step
invokes a deploy command — **60 assertions** (up from 42).

**Dependency re-assessment.** All six remaining high advisories were re-checked
against the live advisory DB: `zod < 4.6.6` (GHSA-mrhx-c7xc-m3w5) and
`@ton/ton` remain `UPSTREAM_BLOCKED` (only `@ton/ton@16.3.0` exists and pins
`zod ^3.21.4`); the `prisma`/`@prisma/config`/`deepmerge-ts`/`effect` chain
stays `DEFERRED` behind a Prisma-7 major. `npm audit fix` was **rejected**: it
proposes **downgrading prisma 6.19.3 → 6.12.0**. Detail:
`FINAL_DEPENDENCY_REVIEW.md` §11. Only safe maintenance patch applied:
`wrangler 4.169.0 → 4.169.1` (no advisory; unrelated to the six).

**Canonical measurement table (new).** Offline **832** (831 at Round 6; +1 in the 2026-11-29 follow-up for a CAPTCHA two-isolate once-only assertion), browser **218**,
real-Postgres **52**, rate-limit HTTP **25**, rate-limit real-Postgres **24**,
isolation **60**, Lighthouse **16/16** median-of-3 (mobile+desktop) and **8/8**
single-run mobile. Detail: `ROUND_6_FINAL_REPORT.md` §3.

---

## 3. Remaining issues (honest, not resolved this round)

| Ref | Severity | Issue | Status / why |
|---|---|---|---|
| FIND-SESSION-01 | MEDIUM | No server-side revocation / 2FA | **RESOLVED_AND_VERIFIED** — DB sessions + TOTP 2FA. |
| FIND-RATE-01 | MEDIUM | Per-isolate rate limiting | **IMPLEMENTED** — pluggable shared store, fail-safe; RPC manual SQL; failure/recovery proven on real Postgres (R4), at the **HTTP level across two instances** (R5, 25/25) and, in R6, **end-to-end HTTP → real PostgreSQL** (24/24). Follow-up (2026-11-29): **CAPTCHA result tokens are once-only across isolates** via the same store (limit 1), covering the last per-isolate gap in this finding. |
| FIND-DEP-01 | MEDIUM | Dependency advisories | **PARTIALLY_RESOLVED** — 8→6, 0 moderate; re-reviewed with exposure proof; R5 ran isolated zod-4 (byte-identical TON output) and Prisma-7 (schema valid) experiments; R6 re-assessed all six with a per-advisory status and rejected `npm audit fix` (it proposes a Prisma *downgrade*); upgrades still upstream/plan-gated. |
| FIND-DB-01 | MEDIUM | No versioned migration history | **IMPLEMENTED** — strategy + baselines + isolated SQLite **and real-Postgres** tests; R5 exercises `_prisma_migrations` stamping + drift detection (mechanics); not applied/stamped to prod. |
| FIND-LEDGER-01 | MEDIUM | Derived (non-double-entry) ledger | **EXTERNAL_REVIEW_REQUIRED** (XR-01/XR-04) — money-movement change. |
| FIND-OBS-01 | MEDIUM | Logging/metrics/error tracking | **IMPLEMENTED & ACTIVATED** — structured logs + request IDs + deep redaction (R5 expands to credential/PII classes) + a Sentry-compatible sink wired into the Worker (unhandled + 5xx + guard bypass) and Next `onRequestError` (2026-11-29, D1); Sentry EU backend live, `ERROR_TRACKING_DSN` set as a Worker secret, ingest verified (HTTP 200). Alert routing (D2) pending. |
| FIND-DOCS-API | LOW | No machine-readable OpenAPI spec | **RESOLVED** — `public/openapi.json` + drift test. |
| CSP unsafe-inline | LOW | CSP `'unsafe-inline'` | **PARTIALLY_RESOLVED** — `script-src-attr 'none'`; R5 splits `style-src` (`'self'`, inline `<style>` blocked) from `style-src-attr`; R6 adds a browser guard proving every inline script is Next's RSC bootstrap or static JSON-LD (0 others); script `'unsafe-inline'` remains (Next bootstrap); browser proves 0 violations. |
| CSRF token | LOW | No CSRF token on dashboard POSTs | **IMPLEMENTED** — cross-origin guard + body cap (on SameSite=Lax). |
| FIND-TEST-01 | MEDIUM | No live DB/E2E/a11y tests | **RESOLVED_AND_VERIFIED** (harnesses) — offline 832, browser 218, Postgres 52, rate-limit HTTP 25, rate-limit real-Postgres 24, isolation 60, Lighthouse 16/16; **CI wiring now live** — public remote + `.github/workflows/ci.yml` (5 jobs), `master` required-checked (R-23). |
| FIND-A11Y-01 | LOW | Heading-order skips lowered Lighthouse a11y to 98 | **RESOLVED_AND_VERIFIED** — `h5→h2`, `h4→h3`, `sr-only` headings; regression guard added. |
| FIND-A11Y-02 | LOW | Dynamic form errors not announced to screen readers | **RESOLVED_AND_VERIFIED** (R5) — `role="alert"`/`role="status"` + regression assertion; no in-page dialog exists. |
| FIND-GOV-01 | HIGH | Round-3 production deploy despite restriction | **PARTIALLY_RESOLVED** — recorded; R4/R5 perform zero deploy; R5 makes the deploy workflow manual-only with a typed confirmation + adds an isolation guard. An enforced approval gate is still required. |
| FIND-SEO-01 | — | SEO optimization | **RESOLVED_AND_VERIFIED** — full SEO program implemented + `seo-test` (164 assertions). |

---

## 4. External review requirements (blocking for any "production-ready" claim)

Tracked in `docs/audit/EXTERNAL_REVIEW_REGISTER.md` (XR-01 … XR-10). These
cannot be satisfied by code changes alone and are **not** claimed as done:

1. **Legal / regulatory classification** of the custodial service (registration,
   licensing, AML/KYC obligations) in the operator's jurisdiction — see
   `docs/compliance/LEGAL_REVIEW_CHECKLIST.md`. All policy pages stay drafts
   with placeholders until signed off.
2. **Financial custody review** — key management (KMS/HSM), hot/cold wallet
   policy, fund segregation, withdrawal authorization, reconciliation. Any
   money-movement change is blocked pending this.
3. **Accounting integrity / double-entry ledger review** (FIND-LEDGER-01).
4. **Privacy regime confirmation** (e.g. DPDP/GDPR/CCPA) and data-retention /
   cross-border positions.
5. **Independent security assessment** (penetration test) — none has been
   run; the bespoke auth/session/2FA stack also needs independent review
   (XR-11).
6. **Accessibility conformance (WCAG 2.2 AA)** by a specialist.
7. **Real business details** (entity, registration number, address, verified
   support contact) must be supplied by the operator; the code will not invent
   them.

---

## 5. Scorecard (evidence-based, updated)

| Category | Max | Initial | R1 | R2 | R3 | R4 | R5 | R6 | Basis for the latest change |
|---|--:|--:|--:|--:|--:|--:|--:|--:|---|
| Application Security | 20 | 15 | 16 | 17 | 17 | 17 | 18 | **18** | +R5: HTTP-level limiter proof (two instances), CSP `style-src` narrowed to `'self'`, expanded credential/PII redaction, isolation guard. R6 adds the HTTP→**real-Postgres** limiter proof and the inline-script provenance guard but removes no cap (no pen-test, script `'unsafe-inline'`, zod/Prisma majors deferred, bespoke auth unreviewed) → unchanged. |
| Reliability & Data Integrity | 20 | 12 | 13 | 15 | 15 | 17 | 18 | **18** | +R5: baseline-stamp + schema-drift detection on real Postgres (52 checks), env-isolation guard, local-only git. R6 enforces the guard for every app/DB harness; caps (derived ledger, unstamped prod baseline, no remote CI) remain → unchanged. |
| Legal & Business Transparency | 15 | 5 | 12 | 12 | 12 | 12 | 12 | **12** | No change; drafts/placeholders unchanged. |
| Feature Completeness | 10 | 7 | 9 | 9 | 9 | 9 | 9 | **9** | No change. |
| API Documentation | 10 | 5 | 7 | 9 | 9 | 9 | 9 | **9** | No change. |
| UI/UX | 10 | 8 | 9 | 9 | 9 | 9 | 9 | **9** | No redesign by instruction; a11y/semantic fixes only. |
| Performance | 5 | 4 | 4 | 4 | 4 | 5 | 5 | **5** | Lab CWV mobile+desktop, median of 3; R6 re-run all 100 (mobile home TBT 15 ms); still capped by field CWV/INP `FIELD_DATA_UNAVAILABLE`. |
| SEO | 5 | 4 | 4 | 4 | 5 | 5 | 5 | **5** | Unchanged; 164 assertions green; deeper SEO scorecard stays 78/100 (denominator 100). |
| Accessibility | 5 | 2 | 3 | 4 | 4 | 4 | 4 | **4** | +R5: live-region (`role="alert"`/`status`) form announcements + no-dialog guard. Formal WCAG 2.2 AA certification still external, which caps this category. |
| **TOTAL** | **100** | **62** | **77** | **83** | **84** | **87** | **89** | **89** | Internal software evidence only. |

Round 6 **does not raise the score**: it converted two already-credited
capabilities into stronger, end-to-end evidence (HTTP → real PostgreSQL rate
limiting; a structural CSP inline-script provenance guard) and expanded the
watchdog coverage, but it removed no cap (pen-test, script `'unsafe-inline'`,
zod/Prisma majors, unapproved-governance, external reviews). Same discipline as
Round 5: **no credit without a removed cap.** **The score is not a promise of
production readiness** — see §4 and the external-review register.

### 5b. Independent financial / legal / operational readiness

This is a **separate assessment** and is **not** raised by internal tests:
**NOT VERIFIED**. Open: legal classification, custody/key management,
double-entry accounting, reconciliation, privacy, AML/KYC, penetration test,
on-chain settlement review, formal WCAG audit, independent auth review
(XR-01…XR-11). **100/100 is deliberately not awarded.**

---

## 6. What is genuinely strong
- Type-safe codebase; clean `tsc`; no `any`/`ts-ignore` in `src/`.
- Defense-in-depth request guard; authoritative IP selection; SSRF-guarded
  webhooks; constant-time comparisons; safe Markdown/JSON-LD (no XSS sink).
- Self-contained CSP + full security-header set; admin surface hidden unless
  configured; every admin route authorized.
- HMAC-signed, retried, persisted webhooks.
- Fee messaging now consistent and code-backed across site, docs, and pages.

## 7. Explicit non-claims
- No "unhackable", "certified", "audited", "bank-grade", or uptime guarantee.
- No invented merchants, volume, reviews, awards, partnerships, or rankings.
- No claim that legal/compliance is complete — drafts only.
- No claim that custody is safe — it is unreviewed.

## 8. Recommended next steps (require approval / dedicated tasks)

Done in Round 2: dependency triage (partial), session revocation + 2FA, shared
rate limiter, structured logging, versioned-migration baseline, OpenAPI spec.

Done in Round 4: real browser E2E (213), real PostgreSQL integration (43),
Lighthouse lab audit (8 pages, all 100), accessibility remediation (axe 0
serious/critical, heading order fixed), root error boundary, dependency
re-review, CSP evaluation, error-tracking requirements, UI/UX-safe contrast and
semantic fixes. **No deploy.**

Done in Round 5: environment-isolation guard (42), HTTP-level rate-limit proof
(25/25), isolated zod-4 / Prisma-7 compatibility experiments, baseline stamping
+ schema-drift detection (Postgres 51/51), CSP `style-src` split, expanded log
redaction + error-tracker adapter seam, live-region form announcements,
mobile+desktop Lighthouse (median of 3), manual-only deploy workflow, local-only
git repo, and `npm run verify`. **No deploy.**

Done in Round 6: CSP inline-script provenance guard (browser 218), real-PostgreSQL
rate-limiter HTTP integration (24/24), isolation guard enforced for every
app/DB harness (60), per-advisory dependency re-assessment (rejected the
`npm audit fix` Prisma downgrade), canonical measurement table, and a full
`npm run verify` regression. **No deploy.**

Still open (require approval or an external party):
1. Plan the **Prisma major upgrade** and the **zod 4 migration** (with
   `@ton/ton` compatibility), each behind a full regression run. (R5/R6 confirmed
   they remain upstream/plan-gated; the repo deps are unchanged.)
2. **Apply** the Postgres baseline + `rate_limit_hit` to staging, then approve a
   production migration window (currently `db:push:prod`).
3. **Activate** the error-tracking sink (implemented 2026-11-29, D1) by setting
   `ERROR_TRACKING_DSN`, then wire dashboards/alerts to the events (D2).
4. Introduce a **nonce/hash-based CSP** once the Next inline-bootstrap constraint
   is resolved.
5. Commission the **custody / legal / privacy / accounting / pen-test / a11y**
   reviews (see `EXTERNAL_REVIEW_REGISTER.md`).
6. Add **live DB / E2E** tests against a staging environment (local cross-viewport
   E2E is already covered).
7. **SEO (done in R3):** technical SEO is implemented and tested. Still external:
   run `docs/seo/SEARCH_CONSOLE_GUIDE.md` after an approved deploy, submit the
   sitemap once, collect real **field** CWV, and start an off-page/backlink
   program. Legal pages stay `noindex` until XR-05 sign-off.

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — but post-Round-6, operator-approved
  deploys on 2026-11-29 shipped the legal content and the R-06 CAPTCHA fix.
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (rollback `f82af645-41f5-476e-bcee-948138424199`).
- **Production DB:** not modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.