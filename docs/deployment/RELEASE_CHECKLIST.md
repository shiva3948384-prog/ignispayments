# IgnisPayments — Release Checklist

Run top to bottom. **A production deploy is a separate, explicitly-approved
step** — this checklist existing does not authorize deploying. The user's rule
stands: no automatic production deploy.

## 0. Scope & approval
- [ ] Change set described; risk register updated.
- [ ] No destructive DB migration included (or it has a reviewed rollback).
- [ ] No pricing change without explicit approval.
- [ ] No live financial operation included in the release.
- [ ] No secret added to the repo or client bundle.
- [ ] `docs/audit/EXTERNAL_REVIEW_REGISTER.md` reviewed; no external item marked
      resolved on the basis of an internal test.

## 1. Code quality gates
- [ ] `npm run typecheck` → exit 0. (It runs `tsc` with a larger Node stack;
      the type graph is deep enough that the default stack can overflow
      non-deterministically. `tsconfig.json` also sets `incremental: false` —
      leaving the standalone `tsc` incremental cache on makes the Next.js
      type-check step overflow the stack.)
- [ ] `npm test` → all offline files pass (currently **17/17 files**, incl. the
      isolation guard). **No test disabled.**
- [ ] `npm run isolation-test` → 60 assertions pass (env isolation guard; asserts
      every app/DB harness calls `assertIsolatedDatabase()`).
- [ ] `npm run migration-test` → 39 assertions pass (isolated SQLite).
- [ ] `npm run postgres-test` → real throw-away PostgreSQL; **52 checks** pass
      (baseline stamp write + schema-fingerprint drift detection). Needs no network.
- [ ] `npm run ratelimit-http-test` → **25/25** HTTP-level limiter checks (two
      real server instances, mock shared store, cross-instance sharing, fail-safe).
- [ ] `npm run ratelimit-pg-test` → **24/24** end-to-end checks: HTTP → **real
      PostgreSQL** `rate_limit_hit` (two instances, concurrency, expiry, recovery).
- [ ] `npm run contract-test` → OpenAPI matches routes; no admin route leaked.
- [ ] `npm run seo-test` → 164 assertions pass (metadata, canonical, sitemap, robots, noindex, JSON-LD, links, favicon consistency, minimums).
- [ ] `npm run build` → PASS; new routes appear in the route map; middleware builds.
- [ ] `npm run e2e:browser` → production build served locally; **218 browser assertions** pass (16 a11y pages, 6 viewports, axe, CSP, inline-script provenance, heading order, live-region announcements, no-dialog guard). Add `--lighthouse` (`npm run e2e:full`) for the 8-page lab audit; `npm run lighthouse:multi` runs mobile **and** desktop, median of 3 (**16/16** combos).
- [ ] `npm run verify` → the full gate end to end: `typecheck` + `test` (incl.
      isolation/migration/contract/seo) + `postgres-test` + `ratelimit-http-test`
      + `ratelimit-pg-test` + `build` + `e2e:full` (browser + 8-page Lighthouse). Use
      `npm run verify:fast` for the offline subset.
- [ ] No `any`/`ts-ignore`/`eslint-disable` added to `src/`.
- [ ] `npm audit` reviewed (known: 6 high, 0 moderate — see `docs/security/FINAL_DEPENDENCY_REVIEW.md`; no new critical, no new moderate).

## 2. Content & accuracy
- [ ] Company and contact details match `src/lib/company.ts` (IgnisPayments, Agra, India, `hello@ignispayments.in`, `9557825058`); no invented registration number or other unverified detail.
- [ ] No fake stats, reviews, certifications, uptime, or guarantees.
- [ ] Fee copy matches code ($0.01 gas, 0.5% swap, 0% for USDT-BEP20, 5%
      withdrawal, **$0.10 minimum invoice** vs **$1 minimum withdrawal/sweep**).
- [ ] Custody described as **custodial** everywhere.
- [ ] Legal pages carry finalized copy but remain **`noindex`** pending counsel review.

## 2b. SEO (Round 3)
- [ ] `SEO_NOINDEX` is **unset** in the production Worker env (not `1`).
- [ ] Every public page has a unique title/description and a self-referencing
      canonical (guarded by `seo-test`).
- [ ] Unreviewed legal drafts + private/transactional routes carry `noindex`;
      none appear in `sitemap.xml`.
- [ ] `robots.txt` still disallows `/api/ /dashboard /admin /pay/ /link/ /demo`
      and references the sitemap.
- [ ] No fabricated ratings/addresses/claims in structured data.
- [ ] Legal pages are **not** moved into `PUBLIC_ROUTES` before XR-05 sign-off.

## 3. Security
- [ ] Security headers / CSP unchanged or improved (`next.config.mjs`).
- [ ] `src/middleware.ts` still enforces the 1 MB body cap + cross-origin guard.
- [ ] Every `/api/admin/*` route still calls `isAdmin()`.
- [ ] Every `/api/dashboard/*` route derives `merchantId` from session.
- [ ] Webhook egress still SSRF-guarded; signature verify still constant-time.
- [ ] `APP_SECRET`, `ADMIN_PASSWORD`, `WALLET_MNEMONIC` present in prod env.
- [ ] `ADMIN_PASSWORD` set only if the console should be reachable.
- [ ] If switching to the shared limiter: `RATE_LIMIT_STORE=db` set **and**
      `manual-2026-11-28e-rate-limit.sql` applied.

## 4. Data
- [ ] **Production Postgres precondition:** `Session`, `SecurityEvent` and
      `RateLimit` must exist. They were created **additively** on 2026-11-29
      (`manual-2026-11-29-session-security.sql` + `manual-2026-11-28e-rate-limit.sql`),
      so a deploy is no longer blocked on them. The migration **baseline is still
      unstamped** in `_prisma_migrations` — stamp it in an approved maintenance
      window. See
      [`DEPLOYMENT_VERIFICATION_2026-11-29.md`](./DEPLOYMENT_VERIFICATION_2026-11-29.md).
- [ ] Round-5/6 real-Postgres proof is green (`npm run postgres-test`, **52 checks**
      incl. `_prisma_migrations` stamp write + schema-fingerprint drift) — see
      `docs/testing/POSTGRES_INTEGRATION_REPORT.md`.
- [ ] Schema change? Then: backup taken, additive-only, rollback written.
- [ ] Follow `docs/database/MIGRATION_STRATEGY.md`; review the SQL before applying.
- [ ] `npm run schema:check` (Postgres derivation) passes if schema touched.
- [ ] No hardcoded account ids, wallets, or balances changed.

## 5. Deploy (only when approved)
- [ ] Record current live Worker version + commit (for rollback). See the version
      taxonomy in `ROLLBACK_PLAN.md` §1.1 (production / previous / local rounds /
      candidate).
- [ ] `npm run cf:secrets` if secrets changed (never commit them).
- [ ] `npm run cf:deploy` (build + deploy) — or staging first, then prod. In this
      repo `cf:deploy` is gated by the operator and is **never** run in a
      "no-deploy" round. It now refuses to build/upload unless
      `IGNIS_CONFIRM_DEPLOY=DEPLOY` is set (Round 6 confirmation gate,
      `scripts/require-deploy-confirmation.mjs`), so an accidental keystroke
      cannot reach production.
- [ ] Record the new version id.

## 6. Post-deploy smoke (production, read-only / non-financial)
- [ ] `GET /api/health` → ok; `GET /api/v1/status` → ok.
- [ ] Homepage, `/pricing`, `/docs`, `/status`, `/support`, `/legal pages` → 200.
- [ ] `GET /robots.txt` → production rules (NOT `Disallow: /`); sitemap URL listed.
- [ ] `GET /sitemap.xml` → valid XML; only public URLs.
- [ ] `GET /manifest.webmanifest` → 200 with the brand icons.
- [ ] Branded 404 returns 404 with the right page.
- [ ] A legal draft (`/privacy-policy`) returns a `noindex` meta tag.
- [ ] Sign-in works; dashboard loads for the operator.
- [ ] Webhook "send test" delivers to a controlled listener.
- [ ] No spike in error rate in Cloudflare observability.

## 7. After
- [ ] Update `PROGRESS_TRACKER.md` + `FINAL_AUDIT_REPORT.md` if scope changed.
- [ ] If anything regressed, follow `ROLLBACK_PLAN.md`.
- [ ] Add a regression test for any bug fixed.

## Explicit non-actions
- Do **not** submit / re-submit the sitemap as part of a deploy. Search Console
  setup and sitemap submission are deliberate, manual actions
  (`docs/seo/SEARCH_CONSOLE_GUIDE.md`), taken only when marketing is ready.
- Do **not** make the unreviewed legal pages indexable before XR-05 sign-off.
- Do **not** change prices, wallets, or balances as part of a release.
- Do **not** enable live financial automation (payouts/sweeps) without an
  explicit, separate decision and custody review.

---

## Deployment Status

- **Deployed this round?** **NO** (Round 5) — this checklist authorises nothing by itself.
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (rollback `f82af645-41f5-476e-bcee-948138424199`).
- **Production DB:** not modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.