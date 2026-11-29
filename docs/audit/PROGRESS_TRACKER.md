# IgnisPayments — Progress Tracker

Statuses: `NOT_STARTED` · `IN_PROGRESS` · `IMPLEMENTED` · `VERIFIED` · `DEFERRED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED`

Last updated: 2026-11-29 (**Round 6 — final technical closure & verification**)

> **Reporting convention:** every report ends with a **Deployment Status** block —
> see `docs/REPORTING_CONVENTIONS.md` (current snapshot lives there).

> **Round 6 scope (no deploy):** a closure-and-verification round — a CSP
> inline-script provenance guard, a real-PostgreSQL rate-limiter **HTTP**
> integration (24/24), isolation-guard wiring enforced for every app/DB harness
> (60 assertions), a per-advisory dependency re-assessment (rejecting the
> `npm audit fix` Prisma downgrade), a canonical measurement table, and a full
> `npm run verify`. **Nothing was deployed and the production database was not
> touched.** Full detail: `docs/audit/ROUND_6_FINAL_REPORT.md` +
> `docs/audit/ROUND_6_IMPLEMENTATION_PLAN.md`,
> `docs/testing/RATE_LIMIT_POSTGRES_E2E_REPORT.md`.

> **Round 5 scope (no deploy):** an isolated hardening round — an environment
> isolation guard, an HTTP-level rate-limit proof across two real server
> instances, isolated zod-4 / Prisma-7 compatibility experiments, real-Postgres
> baseline stamping + schema-drift detection, a CSP `style-src` split, expanded
> log redaction + an error-tracker adapter seam, `role="alert"` form
> announcements, mobile+desktop Lighthouse (median of 3), a manual-only deploy
> workflow, a local-only git repo, and `npm run verify`. **Nothing was deployed
> and the production database was not touched.** Full detail:
> `docs/audit/ROUND_5_FINAL_REPORT.md` + `docs/audit/ROUND_5_IMPLEMENTATION_PLAN.md`,
> `docs/testing/{ENVIRONMENT_ISOLATION_REPORT,RATE_LIMIT_HTTP_E2E_REPORT}.md`,
> `docs/deployment/VERSION_CONTROL_AND_CI_GUIDE.md`.

> **Round 4 scope:** an isolated round of final quality work — a real
> browser E2E + accessibility suite, a real PostgreSQL integration test, a real
> Lighthouse lab audit, dependency re-review, CSP evaluation, error-tracking
> requirements, a root error boundary, an accessibility heading-order fix, and a
> consolidated scorecard. **Nothing was deployed and the production database was
> not touched.** Full detail: `docs/audit/ROUND_4_FINAL_REPORT.md`,
> `docs/security/{FINAL_DEPENDENCY_REVIEW,CSP_EVALUATION,ERROR_TRACKING_REQUIREMENTS}.md`,
> `docs/testing/{BROWSER_TEST_REPORT,POSTGRES_INTEGRATION_REPORT}.md`,
> `docs/performance/LIGHTHOUSE_REPORT.md`, `docs/accessibility/ACCESSIBILITY_REPORT.md`.

> **Round 3 scope:** advanced SEO, technical optimization and search-engine
> readiness — implemented in the real repository with tests and an evidence-based
> scorecard. SEO moved from `DEFERRED` → `IN_PROGRESS → VERIFIED`. No production
> deploy and no live financial operations. Full detail:
> `docs/seo/{INITIAL_SEO_AUDIT,SEO_PROGRESS_TRACKER,ROUTE_INDEXABILITY_MATRIX,CONTENT_QUALITY_AUDIT,TRUST_AND_CONTENT_REVIEW,SEARCH_CONSOLE_GUIDE,FINAL_SEO_REPORT}.md`.

> **Round 2 scope:** resolve the remaining software issues (session security,
> distributed rate limiting, dependency triage, versioned migrations, structured
> logging, OpenAPI, CSP/CSRF), verify the previously-unverified phases, open an
> external-review register, and re-run regression. SEO remains deferred.
> No production deploy and no live financial operations were performed.

> **Priority change (Round 2):** SEO work was **DEFERRED** at the user's request.
> This was **reversed in Round 3** (see above): SEO is now IMPLEMENTED and
> VERIFIED. Existing SEO was preserved throughout, never removed or broken.

## Phase table

| # | Phase | Status | Evidence / notes |
|---|---|---|---|
| 0 | Complete project audit | VERIFIED | `docs/audit/INITIAL_AUDIT.md` + plan + tracker + risk register. Baseline: tsc clean, 10/10 test files passed, production build OK, 8 dep advisories logged. |
| 1 | Premium homepage & UI/UX | IMPLEMENTED | Homepage sections intact; false claims removed (see FIND-CLAIM-01/02); nav/footer extended. |
| 2 | Public website pages | VERIFIED | 20 public routes now exist: `/about /pricing /security /currencies /integrations /developers /docs /status /contact /support /changelog /blog /privacy-policy /terms-of-service /refund-policy /aml-policy /acceptable-use-policy /cookie-policy /merchant-agreement` + branded `not-found`. Each has unique title/description/canonical; build prerenders them. |
| 3 | Legal & compliance transparency | IMPLEMENTED (finalised copy, pending review) | All 7 policy pages + merchant agreement rewritten with the operator's published details (`src/lib/company.ts`); draft banners removed. Pages remain `noindex`; publication gated on external review (see `EXTERNAL_REVIEW_REQUIRED`, `LEGAL_REVIEW_CHECKLIST.md`, `LEGAL_CONTENT_UPDATE_2026-11-29.md`). |
| 4 | Pricing transparency | VERIFIED | `/pricing` documents flat $0.01 gas, 0.5% swap (0% USDT-BEP20), 5% withdrawal commission, $1 minimum. Values match `src/lib/pricing.ts` + `src/lib/settlement.ts` and are asserted by `pricing-test.ts`. |
| 5 | Security audit | IMPLEMENTED | `docs/security/*`. Round 2 added: server-side revocable sessions, TOTP 2FA + recovery codes, distributed rate limiter (fail-safe), structured logging, CSP hardening (`script-src-attr 'none'`), CSRF guard + 1 MB body cap middleware, and `docs/security/DEPENDENCY_TRIAGE.md`. Custody items → EXTERNAL_REVIEW_REQUIRED. |
| 6 | Database audit | IMPLEMENTED | Schema inspected; SQLite source of truth + derived Postgres documented. Round 2 added `docs/database/MIGRATION_STRATEGY.md`, SQLite + Postgres baselines, and `scripts/migration-test.ts` (39 assertions, isolated). Round 5 exercises `_prisma_migrations` baseline stamping + schema-fingerprint drift detection on a real cluster (`postgres-test`; Round 6: **52 checks**). No destructive migration; nothing applied to production. |
| 7 | Merchant dashboard | IMPLEMENTED | Authorization re-verified: every `/api/dashboard/*` route derives `merchantId` from session; withdrawal route has fail-closed reconciliation; payout route validates BEP20 address. Round 2 added the Security page (2FA/sessions/password/activity). |
| 8 | Developer API & docs | IMPLEMENTED | `/developers`, `/integrations`, `/support` pages added; error-code table; docs cross-links. Round 2 added `public/openapi.json` (OpenAPI 3.0.3), kept in sync with real routes by `scripts/contract-test.ts`. |
| 9 | Payment lifecycle sandbox tests | IMPLEMENTED | Offline unit coverage: `checkout-test`, `features-test` (status matrix), `tolerance-test`, `sweep-test`, `autopayout-test`. No live funds used. Full DB/e2e harness remains external (needs staging DB). |
| 10 | Webhook quality & reliability | VERIFIED | HMAC-SHA256 sign/verify round-trip + tamper rejection asserted in `features-test.ts`; 8-attempt backoff engine intact; SSRF re-checked per attempt. |
| 11 | Status page | VERIFIED | `/status` polls real `/api/health` + `/api/v1/status`; shows "Unknown"/"Insufficient historical data" instead of invented uptime. |
| 12 | Technical SEO | **VERIFIED** (Round 3) | Full program: central `pageMetadata()` (per-page OG/Twitter), consistent noindex policy, stable sitemap, robots + `SEO_NOINDEX` switch, `BreadcrumbList`, `/docs` landmark fix, orphan pages linked, descriptive titles, content-accuracy fixes, single brand favicon on every page (cover images used only for social cards), `scripts/seo-test.ts` (164 assertions). Docs in `docs/seo/*`. |
| 13 | Performance optimization | VERIFIED (Round 5, lab) | Static prerendering for 20+ pages; ~103 kB shared JS. Real Lighthouse lab audit — now **mobile + desktop, median of 3** (`npm run lighthouse:multi`): all categories 100 except mobile-home Performance 99.5; LCP 197–1087 ms, CLS ≤0.059, TBT ≤65 ms. Field/CrUX (INP) remains `FIELD_DATA_UNAVAILABLE`. See `docs/performance/LIGHTHOUSE_REPORT.md`. |
| 14 | Accessibility | VERIFIED (automated) | Semantic headings; `scope="col"` + `aria-label`; associated form labels; focus styles. Round 4: real axe + Lighthouse + heading-order + responsive/target-size checks — 0 serious/critical, Lighthouse a11y **100** on all 8 pages, heading-order skips fixed. Round 5: dynamic login/signup errors now carry `role="alert"` (signup success `role="status"`) with a regression assertion + a no-dialog guard. Formal WCAG audit remains external (XR-10). |
| 15 | Support & trust | VERIFIED | `/support` searchable help center (12 articles) + `/contact` + `/status`; no fake response-time promises. |
| 16 | Code quality & refactoring | IMPLEMENTED | No `any`/`ts-ignore`; shared `content.tsx` layout primitives; home false claims fixed; docs wording fixed. |
| 17 | Automated testing | VERIFIED | **17/17** offline test files pass (Round 5 added `isolation-test` + error-tracker tests). Round 2 added `auth-test`, `observability-test`, `migration-test`, `contract-test`; Round 3 added `seo-test` (164); Round 4 added the browser E2E suite (`e2e:browser`, **213**), the real-Postgres suite (43) and Lighthouse. Round 5 extends browser to **217** (live-region + no-dialog), Postgres to **51** (stamp/drift), adds the HTTP rate-limit suite (25/25) and the isolation guard (42). Round 6 takes browser to **218** (CSP inline-script provenance), Postgres to **52**, isolation to **60**, adds the real-Postgres rate-limit HTTP suite (24/24), and reconciles counts (offline **831**). No tests disabled, skipped, or suppressed. |
| 18 | Deployment readiness | IMPLEMENTED (docs) | `docs/deployment/{STAGING_GUIDE,ROLLBACK_PLAN,RELEASE_CHECKLIST}.md` + `VERSION_CONTROL_AND_CI_GUIDE.md`. Round 5 makes the deploy workflow **manual-only** (typed `DEPLOY` confirmation) and creates a **local-only** git repo (no remote, no push). **No production deploy performed in Round 4 or 5**; the Round-3 deploy despite the restriction is recorded in `ROUND_4_FINAL_REPORT.md`. **Follow-up (2026-11-29):** public GitHub remote + CI added and `master` branch-protected (R-21/R-23). |
| F | Final audit report | VERIFIED | `docs/audit/FINAL_AUDIT_REPORT.md`. |

## Conventional (non-phase) fixes discovered in Phase 0

| Ref | Status | Notes |
|---|---|---|
| FIND-DOC-01 README custody mismatch | VERIFIED | README now says "custodial"; diagram + mnemonic wording corrected. |
| FIND-DOC-02 stale schema fee comment | VERIFIED | `feeAmount` comment now describes swap fee, not a 10% commission. |
| FIND-CLAIM-01 homepage "test keys" claim | VERIFIED | Replaced with true "one revocable key per account". |
| FIND-CLAIM-02 homepage "<1s webhook" stat | VERIFIED | Replaced with true "8× webhook auto-retry". |
| FIND-DEP-01 dependency advisories | PARTIALLY_RESOLVED | Patched `@opennextjs/cloudflare` + pinned `postcss` (8 → 6 advisories, 0 moderate). Round 4 re-reviewed all 6; Round 5 ran isolated zod-4 (byte-identical TON address/pubkey/BOC) and Prisma-7 (schema valid) experiments; Round 6 re-assessed all six with a per-advisory status and rejected `npm audit fix` (it proposes downgrading prisma 6.19.3 → 6.12.0). zod needs a zod-4 major (blocked by `@ton/ton`), the Prisma chain needs a Prisma-7 major. Repo deps otherwise unchanged; only safe maintenance patch `wrangler 4.169.0 → 4.169.1`. |
| FIND-RATE-01 per-isolate limits | IMPLEMENTED | Pluggable shared limiter (`MemoryCounterStore` / `DbCounterStore` via `rate_limit_hit`) that fails safe to the local limiter. `manual-2026-11-28e-rate-limit.sql` provides the RPC (not yet applied). Multi-isolate unit test in `observability-test.ts`; Round 5 adds an **HTTP-level** two-instance E2E (25/25); Round 6 adds **HTTP → real PostgreSQL** end-to-end (24/24). Follow-up (2026-11-29): **CAPTCHA result-token once-only is now distributed too** (same store, limit 1), with an offline two-isolate assertion. |
| FIND-SESSION-01 no revocation/2FA | VERIFIED | Server-side DB-backed sessions (revocable, per-request validated), TOTP 2FA + hashed recovery codes; 2FA/password changes revoke all sessions. Covered by `auth-test.ts`. |
| FIND-DB-01 no migration history | IMPLEMENTED | `docs/database/MIGRATION_STRATEGY.md` + SQLite/Postgres baselines + `scripts/migration-test.ts` (isolated). Round 5 exercises `_prisma_migrations` stamping + schema-drift detection on a real cluster; Round 6 raises `postgres-test` to **52 checks**. The Postgres RPC `rate_limit_hit` ships as manual SQL. Nothing applied to production. |
| FIND-LEDGER-01 derived ledger | EXTERNAL_REVIEW_REQUIRED | Ledger is derived; reconciliation needs specialist review (XR-01/XR-04). |
| FIND-OBS-01 no observability | IMPLEMENTED | Structured JSON logging (`src/lib/log.ts`) with key-based redaction, request IDs, and request metrics in `worker.ts`; wired into auth + health paths. Round 5 expands redaction to credential/PII classes and adds a no-op error-tracker adapter seam (`src/lib/error-tracker.ts`). **D1 (2026-11-29):** Sentry-compatible sink + Worker/`onRequestError` wiring shipped (+22 tests); **activated** — Sentry EU, `ERROR_TRACKING_DSN` set as a Worker secret, ingest verified (HTTP 200). Alert routing/retention (D2) still operator-side. |
| FIND-NOTFOUND-01 no custom 404 | VERIFIED | Branded `src/app/not-found.tsx` added. |
| FIND-REPO-01 stray empty dir | VERIFIED | Removed the empty nested `cryptopay/public/brand` directory. |
| FIND-DOCS-API no OpenAPI spec | VERIFIED | `public/openapi.json` published and guarded against drift/leaks by `contract-test.ts` (no admin routes documented). |
| FIND-SEO-01 SEO work | **VERIFIED** (Round 3) | Was DEFERRED in R2; full SEO program implemented and tested in R3 (`docs/seo/*`, `scripts/seo-test.ts`). |
| FIND-TEST-01 no integration/a11y tests | PARTIALLY_RESOLVED | 17 offline files (**832 assertions**), plus a real browser E2E suite (**218 assertions** incl. axe/CSP/heading-order/live-regions/inline-script-provenance on 16 pages), a real-Postgres suite (**52 checks**), an HTTP rate-limit suite (25/25), a **real-Postgres rate-limit HTTP** suite (24/24, R6), an isolation guard (**60**), and Lighthouse (**16/16** median-of-3 mobile+desktop; 8/8 single-run mobile). CI wiring now **live** — public remote `github.com/shiva3948384-prog/ignispayments` + `.github/workflows/ci.yml` (5 jobs); `master` required-checked (R-23, 2026-11-29). |
| FIND-CSP-01 CSP `'unsafe-inline'` scripts | IMPLEMENTED | `script-src-attr 'none'` added (inline event handlers forbidden); CSRF middleware + 1 MB body cap added. Round 5 splits `style-src` (`'self'`; inline `<style>` blocked) from `style-src-attr`. Round 6 adds a browser guard proving every inline script is Next's RSC bootstrap or static JSON-LD (0 others). A full nonce-based script CSP is deferred (Next inlines a bootstrap script; nonce forces dynamic rendering). |
| FIND-CSRF-01 no CSRF defence | IMPLEMENTED | `src/lib/csrf.ts` + `src/middleware.ts` reject cross-origin mutations on cookie-authenticated APIs; SameSite=Lax retained. Covered by `auth-test.ts` + `contract-test.ts`. |