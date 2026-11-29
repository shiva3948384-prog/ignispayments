# IgnisPayments — Initial Engineering Audit (Phase 0)

- **Project:** IgnisPayments (`package.json` name: `ignispayments`)
- **Repository root:** `cryptopay/`
- **Audit date:** 2026-11-28
- **Live deployment:** Cloudflare Worker `cryptopay`, custom domains `ignispayments.in` / `www.ignispayments.in`
- **Live version at audit time:** `e5bb3b26-d731-4683-a9a3-49fb431c7dd7`
- **Method:** static inspection of the working tree + baseline command runs (typecheck, tests, build, dependency audit). No live financial operations were executed. No production data was read or modified.

> Scope note: this audit is *internal software evidence*. It does not constitute a legal, financial-custody, or regulatory review. Items requiring those are marked `EXTERNAL_REVIEW_REQUIRED`.

---

## 1. Baseline command results

| Check | Command | Result |
|---|---|---|
| Type checking | `npx tsc --noEmit` | **PASS** (exit 0, no diagnostics) |
| Unit tests | `npm test` (`node scripts/run-tests.mjs`) | **PASS** — 10/10 test files, all assertions passed |
| Production build | `npm run build` (`prisma generate && next build`) | **PASS** — optimized build; 52 static pages generated; see §1.1 |
| Dependency audit | `npm audit --omit=dev` | **8 advisories** (1 moderate, 7 high) — all transitive; see §5 FIND-DEP-01 |

### 1.1 Test suite composition (`scripts/run-tests.mjs` → 10 files)
`env-test.ts`, `resilience-test.ts`, `admin-test.ts`, `captcha-test.ts`, `checkout-test.ts`, `pricing-test.ts`, `features-test.ts`, `sweep-test.ts`, `tolerance-test.ts`, `autopayout-test.ts`.

These are **deterministic, offline** tests (no network, no funds). Assertion counts observed include: sweep 54, tolerance 11, autopayout 18, env 20. There are **no** component, integration, API-contract, accessibility, or cross-viewport tests in the default suite.

### 1.2 Stack
- **Framework:** Next.js `15.5.29` (App Router), React `19`.
- **Runtime/deploy:** Cloudflare Workers via `@opennextjs/cloudflare` `1.20.18` + `open-next.config.ts` + `worker.ts` (global entry/guard).
- **Database:** Prisma `6.x`. **SQLite is the schema source of truth** (`prisma/schema.prisma`); the Postgres schema is derived at build time by `scripts/postgres-schema.mjs` (`prisma/schema.postgres.prisma`, gitignored). Production data lives in **Supabase Postgres**, accessed via Prisma and via PostgREST (`src/lib/rest.ts`, `src/lib/rpc.ts`) on the edge.
- **Auth/crypto:** `@noble/hashes` HMAC-SHA256 for signing; WebCrypto PBKDF2 (offline) or Postgres `pgcrypto` bcrypt (edge). No `node:crypto` (Workers constraint).
- **Chains:** `@scure/bip32|bip39|base`, `@noble/curves`, `@ton/*`, `ed25519-hd-key`, `qrcode`.
- **Validation:** `zod`.

---

## 2. Repository structure (as-is)

```
cryptopay/
  src/
    app/                      Next.js App Router
      api/v1/                 Public merchant REST API (19 route files)
      api/admin/              Operator console API (auth-gated)
      api/auth/               signup/login/logout/verify/resend
      api/dashboard/          merchant dashboard mutations
      api/pay/[id]/           public checkout status feed
      api/captcha/            self-hosted human verification
      api/webhooks/           outbound test
      blog/, blog/[slug]/     content
      dashboard/              merchant console
      admin/                  operator console (+admin/login)
      docs/, signup/, login/, verify/, pay/[id]/, link/[id]/, demo/
      layout.tsx, page.tsx, error.tsx, manifest.ts, robots.ts, sitemap.ts
    components/               icons, markdown, json-ld, coin-glyphs
    lib/                      ~45 modules (see §3)
  prisma/                     schema.prisma, schema.postgres.prisma (derived), manual SQL, dev.db
  scripts/                    tests, workers, ops + `_*.ps1` scratch scripts
  public/                     brand assets, coins, _headers, llms.txt
  worker.ts                   Cloudflare entry (request guard)
  next.config.mjs             CSP + security headers
  wrangler.jsonc              bindings, cron `*/5 * * * *`
```

Note: an empty stray directory `cryptopay/cryptopay/public/brand/` exists (no files). Non-functional; flagged for cleanup (FIND-REPO-01).

---

## 3. Feature status matrix

Legend: **Fully implemented / Partially / Missing / Mocked / Unverified / External review required**

| Area | Status | Evidence / gap |
|---|---|---|
| Merchant auth (email+password) | Fully implemented | `api/auth/*`, `lib/crypto.ts`, `lib/session.ts` |
| Email verification (Brevo) | Fully implemented | `lib/email-verify.ts`, `lib/email.ts`; gate inert until Brevo configured |
| Merchant session | Fully implemented | signed HMAC cookie, httpOnly, sameSite=lax, secure in prod; 30-day max-age enforced server-side |
| Operator admin console | Fully implemented | `lib/admin-auth.ts`; constant-time checks; 404 unless `ADMIN_PASSWORD` set |
| API key auth + rate limit | Fully implemented | `lib/api-auth.ts`; SHA-256 key hash; 1200/min default |
| Human verification (CAPTCHA) | Fully implemented | `lib/captcha.ts`, `api/captcha/*`; stateless sealed challenge |
| Payments (create/status) | Fully implemented | `lib/payments.ts`, `api/v1/payment*` |
| Checkout (QR, URIs, live status) | Fully implemented | `pay/[id]/*`, `lib/payment-uri.ts` |
| On-chain watcher (18 coins) | Fully implemented | `lib/watcher/*`, `scripts/watcher.ts` |
| Settlement (custodial, USDT-BEP20) | Fully implemented | `lib/convert/*`, `lib/payout/*`, `lib/settlement.ts` |
| Withdrawals + 5% commission | Fully implemented | `lib/settlement.ts` (`COMMISSION_BPS=500`), zero-commission allowlist `agarwalnaman240@gmail.com` |
| Refunds | Fully implemented | `lib/refunds.ts`, billing flow |
| Webhooks (HMAC + retries) | Fully implemented | `lib/webhooks.ts`; `sha256=` signature, 8-attempt backoff |
| Payment links | Fully implemented | `lib/payment-links.ts`, `link/[id]/*` |
| Blog (JSON in Supabase Storage) | Fully implemented | `lib/blog.ts`, `admin/blog/*` |
| SEO (meta, JSON-LD, sitemap, robots, AI crawlers) | Fully implemented | `lib/seo.ts`, `robots.ts`, `sitemap.ts`, `components/json-ld.tsx` |
| Brand/favicon per page + per-article | Fully implemented | v3 brand; article cover used as icon (`blog/[slug]/page.tsx`) |
| **Public/legal pages (Phase 2 set)** | **Missing** | 17 of 18 required routes absent (see §5 FIND-PAGES-01) |
| **OpenAPI specification** | **Missing** | Docs are hand-written HTML (`app/docs/page.tsx`); no spec file |
| **Status page (`/status`)** | **Missing** | Health JSON exists (`api/health`, `api/v1/status`) but no public page |
| **Support/help center** | **Missing** | No `/support`, `/contact`, ticket interface |
| **Custom 404 / global error** | **Partially** | `app/error.tsx` present; no `not-found.tsx`, no `global-error.tsx` |
| 2FA / login history / session revocation | Missing | Stateless signed cookies; no server-side session store |
| Structured logging / error tracking | Missing | `console.error` only; no correlation IDs, no metrics sink |
| Versioned DB migrations | Partially | `db push` + manually-applied SQL (`prisma/manual-*.sql`); no `prisma migrate` history/rollback |
| Double-entry financial ledger | Partially | String-amount ledger fields on `Payment`; balances computed on read; no immutable double-entry journal |
| Accessibility automated tests | Missing | No axe/pa11y in suite |
| Cross-viewport tests | Missing | None in suite |

---

## 4. Architecture notes (security-relevant, verified)

- **Request guard** (`worker.ts` + `lib/ratelimit.ts`): attack-UA blocklist, honeypot/trap paths, suspicion scoring, strike/escalation. In-process (per-isolate) state.
- **Rate limiting** is fixed-window **in-process**; README/source acknowledge it is best-effort across a multi-isolate fleet. `cf-connecting-ip` is used first (not spoofable), `x-forwarded-for` only as last resort.
- **CSP** (`next.config.mjs`): `default-src 'self'`; `script-src`/`style-src` include `'unsafe-inline'` (Next.js bootstrap + inline style props); `img-src` allows `https://*.supabase.co`; `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`. Production-only. HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` all set.
- **No CSRF token.** Mitigated by `sameSite=lax` on session/admin cookies (cross-site POST cannot carry them) and by the API using bearer keys (not cookies). Acceptable for current design; hardening recommended.
- **Markdown renderer** (`components/markdown.tsx`) returns React elements (never an HTML string) → content cannot inject markup. Link/image schemes are allowlisted (`safeHref`/`safeSrc`). **No XSS sink found.**
- **JSON-LD** escapes `<`. **Coin glyphs** are static build-time SVGs (`scripts/gen-coin-glyphs.mjs`).
- **No `dangerouslySetInnerHTML` with user input, no `eval`/`function`, no `child_process`.** No `any`/`ts-ignore`/`ts-expect-error` in `src/`.
- **Admin API authorization:** every `/api/admin/*` route calls `isAdmin()` (23 call sites verified).
- **Webhook egress:** `isAllowedOutboundUrl` (SSRF guard) re-checked before every attempt; HMAC signature constant-time verified.

---

## 5. Findings register

Severity: **CRITICAL / HIGH / MEDIUM / LOW**. Status: NOT_STARTED / IN_PROGRESS / IMPLEMENTED / VERIFIED / BLOCKED / EXTERNAL_REVIEW_REQUIRED.

### FIND-DOC-01 — README describes a self-custodial product; implementation is custodial
- **Severity:** HIGH (trust / legal accuracy)
- **File:** `README.md` (line 6: "self-custodial … no third-party custodian, no processor account"; also "merchant's own wallet" architecture narrative)
- **Evidence:** `src/app/page.tsx:21` ("IgnisPayments is a custodial crypto payment gateway"); `src/lib/payout/index.ts:3` ("The gateway is custodial: converted deposits land in a single hot wallet"); `src/lib/refunds.ts:4`.
- **Impact:** A developer or reviewer reading the README forms a materially wrong custody model, which is a legal/compliance risk if repeated.
- **Recommendation:** Rewrite README custody section to match the actual custodial, USDT-BEP20 settlement model. Keep public marketing claims consistent.
- **Status:** NOT_STARTED

### FIND-DOC-02 — Stale fee comments in schema
- **Severity:** LOW
- **File:** `prisma/schema.prisma:89` ("Gateway commission (10% of the gross amount the buyer pays)"), plus `feeAmount` now repurposed to hold the **swap** fee (`src/lib/payments.ts:209`).
- **Impact:** Misleads maintainers; no runtime effect.
- **Recommendation:** Correct the comment; document that commission is 5% taken at withdrawal, not 10% at invoice time.
- **Status:** NOT_STARTED

### FIND-PAGES-01 — 17 required public/legal pages are missing
- **Severity:** HIGH (business/legal transparency)
- **Evidence:** Only `/`, `/docs`, `/blog`, `/blog/[slug]`, `/login`, `/signup`, `/verify` are public. Absent: `/about`, `/pricing`, `/security`, `/currencies`, `/integrations`, `/developers`, `/status`, `/contact`, `/support`, `/changelog`, `/privacy-policy`, `/terms-of-service`, `/refund-policy`, `/aml-policy`, `/acceptable-use-policy`, `/cookie-policy`, `/merchant-agreement`.
- **Impact:** No published legal terms, no transparent pricing page, no security posture page, no support surface.
- **Recommendation:** Phase 2/3 — create the pages; **do not** invent company/registration/contact details (use a configured placeholder + `LEGAL_REVIEW_CHECKLIST.md`); mark drafts as "pending professional review".
- **Status:** NOT_STARTED

### FIND-DEP-01 — 8 transitive dependency advisories (7 high)
- **Severity:** MEDIUM (triage required)
- **Evidence:** `npm audit --omit=dev` → `effect <=3.22.0` (ReDoS, via `@prisma/client` dev chain), `postcss <=8.5.22` (XSS / arbitrary file read; pulled by `next`), `zod <4.6.6` (memory exhaustion via oversized constrained collections; pulled by `@ton/ton`).
- **Impact:** Mostly build-time / developer-tooling surface; `zod` is used for request validation. Requires per-advisory exploitability review before any forced upgrade (a `next@16` jump is breaking).
- **Recommendation:** Triage per advisory; patch where non-breaking; schedule major upgrades deliberately with regression tests. Do not `npm audit fix --force`.
- **Status:** NOT_STARTED

### FIND-RATE-01 — Rate limiting and CAPTCHA single-use are per-isolate
- **Severity:** MEDIUM
- **Evidence:** `src/lib/ratelimit.ts` (in-process `Map`, `MAX_KEYS`); `README.md` ("single-use is enforced per worker instance (best-effort across the fleet)").
- **Impact:** Under a multi-isolate burst, effective limits are looser than configured.
- **Recommendation:** Document the bound; optionally back the limiter with a shared store (Durable Object / KV / Redis). Hard bound remains the per-IP auth route limit.
- **Status:** NOT_STARTED

### FIND-SESSION-01 — No server-side session revocation, 2FA, or login history
- **Severity:** MEDIUM
- **Evidence:** `src/lib/session.ts` (stateless signed cookie, 30-day max-age); `src/lib/admin-auth.ts` (8h). No session table, no TOTP, no login audit.
- **Impact:** A stolen cookie is valid until expiry; a compromised password cannot be second-factored.
- **Recommendation:** Add optional session version/revocation field on `Merchant`, and design (not auto-enable) 2FA + login-history. Merchants own the account; treat as feature work with UX.
- **Status:** NOT_STARTED

### FIND-DB-01 — No versioned migration history
- **Severity:** MEDIUM
- **Evidence:** `package.json` uses `prisma db push`; changes applied via `prisma/manual-*.sql`; `prisma/schema.postgres.prisma` is generated and gitignored.
- **Impact:** No automated, repeatable migration + rollback trail for production. Schema drift between SQLite (source of truth) and Postgres is possible.
- **Recommendation:** Adopt `prisma migrate` (or a documented, reviewed SQL migration folder) for Postgres; keep a rollback note per migration. **Non-destructive only.**
- **Status:** NOT_STARTED

### FIND-LEDGER-01 — Financial ledger is not double-entry / immutable
- **Severity:** MEDIUM → **EXTERNAL_REVIEW_REQUIRED** for custody sign-off
- **Evidence:** `Payment`/`Sweep`/`Withdrawal`/`Refund` hold human-readable string amounts; balances are derived on read (`src/lib/settlement.ts`, dashboard queries). No immutable journal, no unique settlement reference beyond `txid`.
- **Impact:** Reconciliation relies on derivation; no tamper-evident ledger.
- **Recommendation:** Document current model in `docs/security/SECURITY_ARCHITECTURE.md`; propose (do not auto-apply) an append-only ledger. Specialist review before any change to money movement.
- **Status:** EXTERNAL_REVIEW_REQUIRED

### FIND-OBS-01 — No structured logging, metrics, or error tracking
- **Severity:** MEDIUM
- **Evidence:** only `console.error`/`console.warn` across `src/lib`. CF `observability.enabled=true` exists in `wrangler.jsonc`.
- **Impact:** Incident triage and uptime evidence for a status page are hard to produce.
- **Recommendation:** Add correlation IDs + structured logs; keep a monitoring/incident source for `/status`.
- **Status:** NOT_STARTED

### FIND-NOTFOUND-01 — No custom 404 or global error boundary
- **Severity:** LOW
- **Files:** `src/app/error.tsx` exists; `not-found.tsx` and `global-error.tsx` absent.
- **Impact:** Default 404 UX; branding/SEO gap.
- **Recommendation:** Add branded `not-found.tsx` (+ `global-error.tsx`).
- **Status:** NOT_STARTED

### FIND-REPO-01 — Stray empty directory
- **Severity:** LOW
- **File:** `cryptopay/cryptopay/public/brand/` (empty).
- **Recommendation:** Remove after confirmation (cosmetic).
- **Status:** NOT_STARTED

### FIND-TEST-01 — No component/integration/E2E/a11y/viewport tests
- **Severity:** MEDIUM
- **Evidence:** `scripts/run-tests.mjs` runs 10 offline unit files only.
- **Recommendation:** Phase 17 — add targeted tests using existing patterns; report real counts; never disable tests to pass.
- **Status:** NOT_STARTED

---

## 6. What is already strong (verified)
- Type-safe codebase (clean `tsc`), no `any`/`ts-ignore`, `reactStrictMode`.
- Defense-in-depth request guard; authoritative IP selection; SSRF guard on webhooks; constant-time compares.
- Self-contained CSP and full security-header set; no third-party script origins.
- Safe Markdown/JSON-LD rendering (no XSS sink).
- Admin surface hidden (404) unless configured; every admin route authorized.
- Fee messaging is already consistent across homepage, docs, admin, blog ($0.01 flat + 0.5% swap + 5% withdrawal).
- Recent light "white + purple" theme + v3 brand/favicon, per-article favicon, CSP fixed for Supabase images.

---

## 7. Initial quality scorecard (evidence-based, not aspirational)

| Category | Max | Initial | Basis |
|---|---:|---:|---|
| Application Security | 20 | 15 | Strong auth/crypto/headers/SSRF; gaps: per-isolate limits, no 2FA/revocation, CSP unsafe-inline, dep advisories untriaged |
| Reliability & Data Integrity | 20 | 12 | Resilience gates + tests; gaps: no versioned migrations, derived ledger, no observability |
| Legal & Business Transparency | 15 | 5 | No legal pages, README custody mismatch, no business-info framework |
| Feature Completeness | 10 | 7 | Core gateway complete; missing status/support/pricing/about pages, OpenAPI |
| API Documentation | 10 | 5 | Good hand-written docs; no machine-readable spec/versioning page |
| UI/UX | 10 | 8 | Cohesive light theme, responsive, dashboard present; missing empty/error polish on new surfaces |
| Performance | 5 | 4 | Inlined coin SVGs, immutable asset caching, static generation |
| SEO | 5 | 4 | Strong meta/JSON-LD/sitemap/robots; missing pages/custom 404 |
| Accessibility | 5 | 2 | Semantic HTML, but no audit/tests, unknown contrast/keyboard gaps |
| **TOTAL** | **100** | **62** | Internal software evidence only |

These scores are **internal**; financial custody, legal, and regulatory readiness remain `EXTERNAL_REVIEW_REQUIRED` and are excluded from any readiness claim.

---

## 8. Audit conclusion
The platform is a mature, well-structured codebase with strong security fundamentals and a clean baseline (typecheck/build/tests pass). The highest-value, lowest-risk improvements are **business transparency** (missing pages/legal), **documentation accuracy** (README/schema), and **observability/testing/SEO completeness** — followed by carefully-reviewed security hardening. No CRITICAL code-execution or injection defect was found in `src/`.
