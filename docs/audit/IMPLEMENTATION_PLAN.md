# IgnisPayments — Implementation Plan

Companion to `INITIAL_AUDIT.md`. Executes the 18-phase improvement program **incrementally**, preserving all working functionality and branding.

## Ground rules applied to every phase
1. Inspect before changing; never rebuild from scratch.
2. No removal/duplication of working features; branding + API surface preserved.
3. No destructive DB changes, no pricing changes, no production deploy, and no live financial operations without explicit approval.
4. No fake data, reviews, statistics, certifications, or uptime claims.
5. Every phase: change → test → regression check → update `PROGRESS_TRACKER.md` → report in Hinglish.
6. Public copy, code, and technical docs stay in professional English.

## Authorization model
- **Auto-approved (safe, reversible):** docs, new/edited pages, SEO metadata, accessibility, tests, refactors that don't change behavior, README accuracy.
- **Approval required:** pricing changes, database migrations, deployment, live financial actions, sensitive infra.
- **Always external:** legal/compliance sign-off, custody/financial-security review.

## Phase map (finding → phase)

| Phase | Focus | Key findings | Primary deliverables | Approval |
|---|---|---|---|---|
| 0 | Full audit + baseline | all | `docs/audit/*` (this folder) | Auto (done) |
| 1 | Premium homepage & UI/UX | UX polish | Refine homepage sections; loading/empty/error states; demo labelled | Auto |
| 2 | Public website pages | FIND-PAGES-01 | `/about /pricing /security /currencies /integrations /developers /status /contact /support /changelog`, legal route shells | Auto |
| 3 | Legal & compliance transparency | FIND-PAGES-01 | Draft legal pages + `docs/compliance/LEGAL_REVIEW_CHECKLIST.md` | Draft auto, publish = external |
| 4 | Pricing transparency | — | `/pricing` page; single source of truth; consistency check | Auto (no price changes) |
| 5 | Security audit | dep, rate, session | `docs/security/*` (4 docs); hardening where safe | Review for custody |
| 6 | Database audit | FIND-DB-01, LEDGER-01 | Constraint/index review; migration + rollback notes | Migration = approval |
| 7 | Merchant dashboard | UX | Filters/search/pagination/empty-error states | Auto |
| 8 | API & docs | OpenAPI missing | `docs/api/openapi.*` + versioning/troubleshooting | Auto |
| 9 | Payment lifecycle sandbox tests | — | Deterministic sandbox tests (no real funds) | Auto |
| 10 | Webhook reliability | — | Dashboard delivery status surfacing + tests | Auto |
| 11 | Status page | `/status` missing | Real-signal status page (no fake uptime) | Auto |
| 12 | Technical SEO | not-found, new pages | Custom 404, sitemap/robots updates, `docs/seo/SEO_AUDIT.md` | Auto |
| 13 | Performance | — | Measure; justified optimizations; before/after | Auto |
| 14 | Accessibility | no a11y tests | WCAG 2.2 AA pass + automated checks | Auto |
| 15 | Support & trust | missing | Help center, contact/support, vuln-disclosure draft | Draft auto, publish = external |
| 16 | Code quality | — | Dead code/dup/token cleanup, error boundaries | Auto |
| 17 | Automated testing | FIND-TEST-01 | Unit/integration/a11y/viewport tests | Auto |
| 18 | Deployment readiness | — | `docs/deployment/*` (staging, rollback, release checklist) | Deploy = approval |
| Final | Audit report | — | `docs/audit/FINAL_AUDIT_REPORT.md` | Auto |

## Sequencing (batched, so regressions stay contained)
1. **Batch A — Transparency & SEO foundations (safe, high-visibility):** Phases 2, 3 (drafts), 4, 12 + README/schema doc fixes.
2. **Batch B — Engineering hardening (mostly docs + safe code):** Phases 5, 6 (review only), 16, 8.
3. **Batch C — Product polish:** Phases 7, 10, 11, 15.
4. **Batch D — Quality gates:** Phases 9, 13, 14, 17.
5. **Batch E — Release docs:** Phase 18 + FINAL_AUDIT_REPORT.

## Guardrails for content
- Legal pages use a **configured business-info placeholder** and an explicit "DRAFT — pending professional review" banner until signature-ready. No invented names/numbers/addresses/emails.
- `/status` derives from real signals (`/api/health`, `/api/v1/status`) and shows "insufficient historical data" rather than a fabricated uptime.
- Pricing page reflects the code truth: flat **$0.01** gas + **0.5%** swap (0% for USDT-BEP20) + **5%** withdrawal commission (0% allowlisted), min withdrawal **$1**.

## Definition of done per phase
- Deliverable files exist and are internally consistent.
- `npx tsc --noEmit` clean; `npm test` green; production `npm run build` succeeds.
- `PROGRESS_TRACKER.md` updated; residual issues logged in `RISK_REGISTER.md`.
