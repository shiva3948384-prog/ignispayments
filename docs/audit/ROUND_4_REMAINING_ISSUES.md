# Round 4 — Consolidated Remaining Issues Inventory

**Date:** 2026-11-29
**Purpose:** one evidence-based inventory of what is still open after Rounds 1–3,
without re-listing completed work. Each row names the real evidence, the
severity, the affected files, and what would be required to close it.

**Status vocabulary:** `RESOLVED_AND_VERIFIED` · `IMPLEMENTED` ·
`PARTIALLY_RESOLVED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED`.

Severity is *residual* severity after the controls listed in the evidence column.

| ID | Area | Residual issue | Severity | Evidence | Affected files | To close | Status |
|---|---|---|---|---|---|---|---|
| ISS-01 | Dependencies | 6 high advisories remain in the tree (2 root causes: `zod` major, Prisma 6/7 chain) | Medium (no reachable path) | `npm audit` = 6 high; no array schemas parse input; 1 MB body cap; see `docs/security/FINAL_DEPENDENCY_REVIEW.md` | `package.json`, `package-lock.json` | zod 4 + Prisma 7 migration with regression | **BLOCKED** (upstream) / controls **RESOLVED_AND_VERIFIED** |
| ISS-02 | Auth | Custom authentication stack has no independent review | High | Internal tests only (`scripts/auth-test.ts`, 57 assertions); no third-party assessment | `src/lib/session.ts`, `src/lib/totp.ts`, `src/lib/twofactor.ts`, `src/lib/csrf.ts` | Independent security review (XR-11) | **EXTERNAL_REVIEW_REQUIRED** |
| ISS-03 | Database | Production migration history (`_prisma_migrations`) is not stamped; tables exist additively | Medium | `docs/database/MIGRATION_STRATEGY.md`; Round-3 additive SQL applied, baseline not recorded | `prisma/migrations_postgres/**`, production DB | Approved baseline stamp in a maintenance window | **PARTIALLY_RESOLVED** (real Postgres test passes; prod untouched) |
| ISS-04 | CSP | `script-src`/`style-src` still allow `'unsafe-inline'` | Low–Medium | `next.config.mjs`; nonce/hash evaluation below; browser test proves no CSP breakage | `next.config.mjs`, `src/middleware.ts` | Nonce CSP *if* static rendering can be preserved | **PARTIALLY_RESOLVED** |
| ISS-05 | Observability | No external error-tracking/metrics SaaS is connected | Medium | `src/lib/log.ts` (structured JSON + redaction); requirements documented | `src/lib/log.ts`, `worker.ts` | Authorised Sentry/OTLP integration | **IMPLEMENTED** (logging) / integration **BLOCKED** on authorisation |
| ISS-06 | Rate limiting | Shared-store fallback is per-instance, not cluster-wide | Low | `scripts/observability-test.ts` explicitly asserts the limitation; fails *safe* | `src/lib/ratelimit-store.ts` | Always-on shared store + alerting | **PARTIALLY_RESOLVED** (documented, fail-safe) |
| ISS-07 | Accessibility | Formal WCAG 2.2 AA conformance not certified | Medium | axe serious/critical = 0 across 8 pages (Round 4); automated ≠ certification | `src/app/**`, `src/app/globals.css` | Independent accessibility audit (XR-10) | **EXTERNAL_REVIEW_REQUIRED** |
| ISS-08 | Performance | No real-user field CWV / INP data | Low | Lighthouse *lab* data only; INP cannot be claimed without field data | — | RUM deployment | **PARTIALLY_RESOLVED** (lab measured) |
| ISS-09 | SEO | Off-page SEO (backlinks, campaigns, Search Console) intentionally not done | Info | Round-4 instructions forbid it; technical SEO verified | — | Future marketing work | **BLOCKED** (by scope) |
| ISS-10 | Financial / legal | Custody, ledger, reconciliation, AML/KYC, pen-test, on-chain settlement | High | XR-01…XR-09 remain open | see `EXTERNAL_REVIEW_REGISTER.md` | Independent specialists | **EXTERNAL_REVIEW_REQUIRED** |
| ISS-11 | Operations | Payouts/conversion still depend on a single operator | Medium | `AUTO_PAYOUT_ENABLED` guardrail; runbooks | `docs/security/INCIDENT_RESPONSE.md` | Staffing / automation | **OPEN** |
| ISS-12 | Test infrastructure | Browser/Lighthouse/Postgres suites are local, not in CI | Medium | No `.git` repository and no CI runner in this folder; suites are reproducible scripts | `scripts/e2e-*.mjs`, `scripts/lighthouse-run.mjs`, `scripts/postgres-integration.mjs` | Version control + CI job | **BLOCKED** (no CI) |
| ISS-13 | Release governance | Round 3 executed a production deploy despite release restrictions | High (process) | `docs/deployment/DEPLOYMENT_VERIFICATION_2026-11-29.md`; live version `6976cdda…` | `docs/deployment/RELEASE_CHECKLIST.md`, `docs/REPORTING_CONVENTIONS.md` | Enforced approval gate; dev isolation verified | **PARTIALLY_RESOLVED** (recorded; isolation verified) |

## Closed / improved in Round 4 (for context, not re-tested here)

- Missing root error boundary → `src/app/global-error.tsx` added.
- Unused devDependency `cryptocurrency-icons` removed.
- Safe in-range updates: `@types/node`, `@types/react`, `wrangler`.
- Browser suite now asserts CSP + security headers and CSP non-breakage.
- Real PostgreSQL integration test added and passing.

## Severity summary

| Severity | Count |
|---|---:|
| High (external or process) | 4 (ISS-02, ISS-10, ISS-13, + custody inside ISS-10) |
| Medium | 5 |
| Low / Info | 3 |

No item in this inventory can be closed by internal testing alone where the
status says `EXTERNAL_REVIEW_REQUIRED`; code can only prepare evidence.

---

## Deployment Status

- **Deployed this round?** **NO** (Round 4) — inventory only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.