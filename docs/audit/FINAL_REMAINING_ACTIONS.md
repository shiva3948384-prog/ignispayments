# IgnisPayments — Final Remaining Actions

**Updated:** 2026-11-29 (Round 6 — final technical closure & verification)
**Purpose:** one honest, de-duplicated list of everything still open after Round 6.
Internal technical work is closed for the current scope; the items below need an
**upstream fix**, an **operator decision/maintenance window**, **authorisation**,
or an **external reviewer**. Nothing here is claimed as done.

Legend: `UPSTREAM_BLOCKED` · `DEFERRED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED` ·
`FIELD_DATA_UNAVAILABLE` · `PARTIALLY_RESOLVED`.

---

## A. Dependency advisories (6 high)

Source: `docs/security/FINAL_DEPENDENCY_REVIEW.md` §11.

| ID | Action | Blocked on | Status |
|---|---|---|---|
| A1 | Upgrade `zod` 3 → 4 (clears GHSA-mrhx-c7xc-m3w5 and therefore the `@ton/ton` row) | `@ton/ton@16.3.0` pins `zod ^3.21.4`; no newer `@ton/ton` exists | **UPSTREAM_BLOCKED** |
| A2 | Upgrade Prisma 6 → 7+ (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`) | a dedicated Prisma-7 compatibility migration | **DEFERRED** |
| A3 | Re-check advisory #6 (`effect <=3.22.0`) during A2 | even `@prisma/config@7.10.1` pins `effect@3.20.0` | **DEFERRED** (open question) |

**Do not** run `npm audit fix` (it proposes a Prisma *downgrade* 6.19.3 → 6.12.0)
or `--force`, and **do not** add overrides on `zod`/`effect`/`deepmerge-ts`
without independent review (they sit under financial/encoding libraries).

---

## B. CSP `script-src 'unsafe-inline'`

| ID | Action | Notes | Status |
|---|---|---|---|
| B1 | Adopt a nonce- or hash-based script CSP | Nonce forces dynamic rendering (loses static/edge caching, adds LCP/TTFB cost); hashing 440 per-page RSC chunks is unstable and needs `'strict-dynamic'`. Now guarded by an inline-script provenance assertion. | **PARTIALLY_RESOLVED** |

Source: `docs/security/CSP_EVALUATION.md` §10.

---

## C. Database / release operations (operator-gated)

| ID | Action | Blocked on | Status |
|---|---|---|---|
| C1 | Stamp the production `_prisma_migrations` baseline (`prisma migrate resolve --applied 0001_baseline`) | approved maintenance window | **BLOCKED** |
| C3 | Create a remote repo + CI + branch protection | operator decision; **no push** in Rounds 4–6 | **BLOCKED** |
| C4 | First approved production deploy of the current candidate | operator approval; Round 3 deploy is recorded as a process failure | **BLOCKED** |

> **Already applied (not open):** the production `RateLimit` table and
> `rate_limit_hit` function were created additively on 2026-11-29 (Round 3) and
> `RATE_LIMIT_STORE=db` is live. Only re-probe after a schema change; see
> `docs/deployment/DEPLOYMENT_VERIFICATION_2026-11-29.md` §10.

Source: `docs/database/MIGRATION_STRATEGY.md`, `docs/deployment/RELEASE_CHECKLIST.md`,
`docs/audit/RISK_REGISTER.md` (R-21/R-22/R-23).

---

## D. Observability

| ID | Action | Blocked on | Status |
|---|---|---|---|
| D1 | Activate a real error-tracking sink (adapter seam `src/lib/error-tracker.ts` is ready) and wire dashboards/alerts | operator authorisation + account | **BLOCKED** |
| D2 | Alert on structured-log error/latency thresholds | depends on D1 / log shipping | **BLOCKED** |

Source: `docs/security/ERROR_TRACKING_REQUIREMENTS.md`.

---

## E. Performance measurement

| ID | Action | Blocked on | Status |
|---|---|---|---|
| E1 | Collect **field** Core Web Vitals / INP (CrUX or RUM) | requires an approved production deploy + real traffic | **FIELD_DATA_UNAVAILABLE** |
| E2 | Off-page authority / Search Console measurement | external (post-deploy) | **EXTERNAL_REVIEW_REQUIRED** |

Source: `docs/performance/LIGHTHOUSE_REPORT.md`, `docs/seo/FINAL_SEO_REPORT.md`.

---

## F. External specialist reviews (authoritative register)

`docs/audit/EXTERNAL_REVIEW_REGISTER.md` — **XR-01 … XR-11, all open**:

1. Legal / regulatory classification and licensing (XR-02).
2. Financial custody, key management (KMS/HSM), wallet policy, segregation (XR-05).
3. Double-entry accounting / reconciliation review (XR-01/XR-04, FIND-LEDGER-01).
4. Privacy regime and data-retention/cross-border (XR-03).
5. Independent penetration test (XR-06).
6. On-chain settlement review (XR-07).
7. Formal WCAG 2.2 AA audit (XR-10).
8. Independent review of the bespoke auth/session/2FA stack (XR-11).
9. AML/KYC obligations (XR-08).
10. Operator-supplied real business/entity details (XR-09).

**Any money-movement change remains blocked pending #2/#3.** These cannot be
closed by code and are not claimed as complete.

---

## G. Recently closed in Round 6 (for reference)

| Was | Now |
|---|---|
| Rate limiter proven only with a mock store | **real-PostgreSQL HTTP integration, 24/24** |
| Isolation guard opt-in (imported but not called in E2E) | **enforced for every app/DB harness (60 guard assertions)** |
| Lighthouse counts read as "16 vs 8" | **documented as two different suites** |
| Mobile-home score rounding unexplained | **raw-vs-rounded explained; both now 100** |
| Stale doc counts (29/42/51/217/813) | **reconciled (60/52/218/831)** |
| `next build` type-check intermittent stack overflow | **`--stack-size=8192` on all build entrypoints + guard** |
| Accidental `npm run cf:deploy` could reach production | **local confirmation gate (`IGNIS_CONFIRM_DEPLOY=DEPLOY`) + guard assertion** |

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — this is an actions list.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not contacted or modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.