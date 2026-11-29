# IgnisPayments — Round 4 Final Report

**Round:** 4 — Final software quality, security, performance, browser and
accessibility verification
**Date:** 2026-11-29
**Mode:** **isolated development round — no production deployment, no production
database change, no live financial operation.**

**Status vocabulary used in this report:** `RESOLVED_AND_VERIFIED` ·
`IMPLEMENTED` · `PARTIALLY_RESOLVED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED`.

---

## 1. Executive summary

Round 4 converted previously "asserted by inspection" claims into **measured,
reproducible evidence** using real tooling:

| Capability | Before Round 4 | Round 4 result |
|---|---|---|
| Browser E2E | none | **213/213** assertions, real Edge + axe-core |
| Accessibility | semantic fixes only | axe **0 serious/critical** on 16 pages; Lighthouse a11y **100** on 8 pages |
| PostgreSQL | SQLite-only migration tests | **43/43** checks on a real throw-away PostgreSQL cluster |
| Lighthouse | "no browser runner" | **8/8 pages, 100** across Performance/A11y/Best-Practices/SEO |
| Dependencies | 6 high advisories triaged | re-reviewed with exposure proof + upgrade regression plan; safe bumps applied |
| Error boundary | missing root boundary | `src/app/global-error.tsx` added |
| CSP | `unsafe-inline` | fully evaluated (nonce/hash), proven non-breaking in a real browser |
| Rate limiter | unit-tested | concurrency / expiry / failure-recovery / fallback-limits verified |

The result is a **substantially stronger internal software-quality evidence
base**. It is **not** a certification: legal, custody, accounting, privacy,
pen-test and formal WCAG reviews remain external (XR-01…XR-11).

**Internal engineering score: 87/100** (see §6). **Independent readiness: NOT
VERIFIED** (external blockers unchanged).

---

## 2. Deployment status & isolation verification

### 2.1 This round

- **Deployed this round?** **NO.**
- **Live Worker version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production database:** **not modified.**
- **Live financial operations:** **none.**
- **Local vs live:** **local is ahead** of live (Round-4 work is undeployed).

### 2.2 Disclosure — the previous round deployed despite the restriction

The task brief states that a previous round executed production changes despite
release restrictions. This is confirmed by the repository's own evidence and is
recorded here as a **process failure**, not glossed over:

- `docs/deployment/DEPLOYMENT_VERIFICATION_2026-11-29.md` §10 records a real
  deploy at `2026-11-29T05:13:11Z` → Worker version
  `6976cdda-32bf-4670-be49-abfad6673149`, after applying additive production SQL
  (`Session`, `SecurityEvent`, `RateLimit`, `rate_limit_hit`).
- The live site serves that version today.
- **Status:** `PARTIALLY_RESOLVED` — recorded, and isolation for this round is
  verified below. The *governance* fix (an enforced approval gate) is still
  required.

### 2.3 This round's isolation controls (verified)

| Control | How it was verified |
|---|---|
| No automatic deploy from this folder | The folder is **not a git repository**; a push-triggered workflow cannot fire. Every historical Worker version is `Source: version_upload`. |
| No deploy command executed | Only local `npm run build` / `next start`; `cf:deploy` was never invoked. Live version unchanged. |
| App database isolated | `.e2e/e2e.db` (synthetic schema + synthetic rows only), not Supabase. |
| App server isolated | `next start` bound to `127.0.0.1:3100`. |
| Storage isolated | offline mock Supabase on `127.0.0.1:54321`. |
| Postgres isolated | throw-away cluster on `127.0.0.1:55432` under `.e2e/pgdata`, **stopped and deleted** after the run. |
| Financial automation off | watcher / sweep / swap / payout disabled in the E2E env. |
| No real identities | only `e2e.merchant@ignis.test`, synthetic addresses and orders. |
| No live funds | no payment, payout, withdrawal, sweep, swap, refund or settlement executed. |

**Residual risk:** the working copy can still be deployed manually by a human.
The only durable prevention is an approval gate + branch protection once the
project is under version control (R-21, R-23).

---

## 3. Task-by-task results (Tasks 1–17)

### Task 1 — Complete remaining-issues audit → `RESOLVED_AND_VERIFIED`
Consolidated inventory written to `docs/audit/ROUND_4_REMAINING_ISSUES.md`:
13 tracked issues (ISS-01…ISS-13), each with residual severity, evidence,
affected files and closing requirement. Completed work is not re-listed.

### Task 2 — Dependency vulnerabilities → `PARTIALLY_RESOLVED` / upstream `BLOCKED`
`docs/security/FINAL_DEPENDENCY_REVIEW.md`.

- `npm audit`: **6 high, 0 moderate, 0 critical** (639 dependencies).
- All six collapse to **two upstream roots**: (A) `zod <4.6.6` (no 3.x
  backport; `@ton/ton@16.3.0` pins `zod ^3.21.4`), (B) the `prisma` 6→7+ chain
  (`@prisma/config` → `deepmerge-ts`, `effect`).
- **Exploitability:** the zod advisory requires an unbounded **array** schema
  parsing untrusted input; a repository-wide search found **zero** array/record
  schemas in `src/`, and a **1 MB** mutating-body cap applies. The Prisma-chain
  advisories are **CLI/build-time** only.
- Safe in-range updates applied: `@types/node` 22.20.7, `@types/react` 19.3.3,
  `wrangler` 4.169.0. Unused `cryptocurrency-icons` removed.
- No `npm audit fix --force`; audit config untouched.
- **Upgrade regression plan** documented (§8 of the review): compatibility
  tests + the full 729/browser/Postgres/build gate.
- **Status:** zero *exploitable* vulnerabilities `RESOLVED_AND_VERIFIED`; the
  report count stays `PARTIALLY_RESOLVED`; majors `BLOCKED` upstream.

### Task 3 — Authentication security verification → `RESOLVED_AND_VERIFIED` (internal)
`scripts/auth-test.ts` extended to **57 assertions**, covering: session expiry,
revocation (single + all), cross-account isolation, password-change revocation,
TOTP RFC 6238 vectors, ±1 window drift, recovery-code one-time consumption
(8→7, reuse rejected), 2FA-disabled/unknown-merchant rejection, security-event
logging with hashed IPs, and CSRF allow/deny matrix.
**Independent review of the custom auth stack remains `EXTERNAL_REVIEW_REQUIRED`
(XR-11).**

### Task 4 — Database integration testing → `RESOLVED_AND_VERIFIED` (real Postgres)
`docs/testing/POSTGRES_INTEGRATION_REPORT.md`; `scripts/postgres-integration.mjs`
registered as `npm run postgres-test`.

- Real **PostgreSQL 19** via `embedded-postgres`, throw-away cluster, **UTF-8**.
- **43/43 checks:** schema init (14 tables), indexes/FKs, reproducibility,
  `rate_limit_hit` fixed-window RPC on real PL/pgSQL, unique/FK/not-null
  violations (`23505`/`23503`/`23502`), session revocation at storage level,
  hashed-IP security events, cascade delete, JSON logical backup → restore into a
  second constrained DB, transactional DDL rollback.
- **Production untouched.** Baseline stamping remains a deliberate maintenance
  step (`PARTIALLY_RESOLVED`, `docs/database/MIGRATION_STRATEGY.md`).

### Task 5 — Distributed rate limiter verification → `RESOLVED_AND_VERIFIED` (limits documented)
`scripts/observability-test.ts` (58 assertions) now proves: 50 concurrent hits
counted exactly, multi-instance enforcement via the shared store, counter expiry
and single-window reset, **recovery after a transient shared-store failure**, and
that the **local fallback does not silently weaken** the guarantee (it enforces
the per-process limit and is explicitly asserted *not* cluster-wide).
HTTP 429 mapping exists on every auth/pay endpoint with `Retry-After`
(code-verified); the limiter *decision* is unit-tested. No production config was
changed. Fallback scope limitation stays `PARTIALLY_RESOLVED` (ISS-06).

### Task 6 — Advanced CSP → `PARTIALLY_RESOLVED` (evaluated, proven non-breaking)
`docs/security/CSP_EVALUATION.md`.

- Present: no `unsafe-eval`, no wildcard script source, `script-src-attr 'none'`,
  `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`,
  `form-action 'self'`, full security-header set, no `X-Powered-By`.
- Nonce CSP **evaluated and deferred**: it would force dynamic rendering and
  destroy static prerendering / edge caching. Hash CSP is not viable (Next
  embeds per-page RSC payload). Rejected with reasons, not silently ignored.
- Browser proof: **0 CSP violations** while navigating public, auth, dashboard,
  blog and 404 pages; **15 security assertions** pass.
- `unsafe-inline` removal: `PARTIALLY_RESOLVED`, mitigated by
  `script-src-attr 'none'` and zero user-controlled HTML sinks.

### Task 7 — Error tracking & observability → `IMPLEMENTED` / integration `BLOCKED`
`docs/security/ERROR_TRACKING_REQUIREMENTS.md`; `scripts/observability-test.ts`
extended to **58 assertions**: deep/case-insensitive redaction (incl. arrays),
emitted-JSON validation, error-stream classification, request-id bounds, path-only
logging, IP masking, never-throwing logger.
No paid service was activated; no metrics were fabricated. External tracker
activation `BLOCKED` on authorisation (ISS-05, R-25).

### Task 8 — Real browser E2E → `RESOLVED_AND_VERIFIED`
`docs/testing/BROWSER_TEST_REPORT.md`; `scripts/e2e-browser.mjs`; `npm run e2e:browser`.
**213/213 assertions**: 14 public routes, navigation, mobile menu, custom 404,
login validation + synthetic auth, 8 dashboard routes + empty state, keyboard
focus, console errors, failed requests, CSP violations, responsive + touch
targets, axe + heading order on 16 pages.

### Task 9 — Lighthouse → `RESOLVED_AND_VERIFIED` (lab)
`docs/performance/LIGHTHOUSE_REPORT.md`; `scripts/lighthouse-run.mjs`; `npm run e2e:full`.
**8/8 pages**: Performance **100**, Accessibility **100**, Best Practices
**100**, SEO **100**. Artifacts saved as JSON + HTML in `.e2e/lighthouse/`.

### Task 10 — Core Web Vitals → `PARTIALLY_RESOLVED` (lab measured, field absent)
Lab: LCP **716–983 ms** (target ≤2.5 s), CLS **0–0.059** (target ≤0.1), TBT
**10–21 ms**. **INP and field/CrUX data are not claimed** because no real-user
data exists offline. Static prerendering, inlined coin SVGs, ~103 kB shared JS and
zero third-party scripts are the levers already in place.

### Task 11 — Mobile responsiveness → `RESOLVED_AND_VERIFIED`
31 responsive assertions at **320/360/390/414/768/1024/1440/1920 px**: no
horizontal overflow, correct nav mode, 24×24 px control targets. Theme unchanged.

### Task 12 — Accessibility → `RESOLVED_AND_VERIFIED` (automated) / `EXTERNAL_REVIEW_REQUIRED` (certification)
`docs/accessibility/ACCESSIBILITY_REPORT.md`. Fixed: footer `h5→h2`, step
`h4→h3`, `sr-only` section headings on `/contact` `/changelog` `/integrations`,
muted-text and POST-chip contrast tokens. axe **0 serious/critical** on 16 pages;
Lighthouse a11y **100** on 8 pages; heading-order regression guard added.
Formal WCAG 2.2 AA certification remains XR-10.

### Task 13 — SEO final verification → `RESOLVED_AND_VERIFIED`
`npm run seo-test` → **164/164**. Unique metadata, canonicals, sitemap, robots,
noindex (legal drafts + private routes), structured data, OG, favicon
consistency, internal links, real HTTP status, staging `SEO_NOINDEX` switch.

- **Scorecard denominator:** exactly **100**. The earlier 110-summing table was
  re-normalised in `docs/seo/FINAL_SEO_REPORT.md`; the method and the correction
  are documented there. **Weights were not manipulated** to inflate a score; the
  consistent total stays **78/100**.
- Off-page work (backlinks, campaigns, AI Mode, Search Console submission) was
  **not** performed, per the brief.

### Task 14 — Code-quality final pass → `IMPLEMENTED`
- Missing root error boundary → `src/app/global-error.tsx` (inline light-theme
  styles, no dependency on providers).
- Unused dependency `cryptocurrency-icons` removed.
- No `any`, no `@ts-ignore`/`@ts-expect-error` in `src/`; only 5 legitimate
  `as unknown as` module boundaries.
- No `eval()` / `new Function()`.
- `dangerouslySetInnerHTML` only at two audited sites: JSON-LD (static data, `<`
  escaped) and the hard-coded coin-SVG map (returns `null` for unknown keys).
- `prefers-reduced-motion` handling present.
- Residual: no CI, and some client `fetch().then()` chains rely on component-level
  guards rather than a global handler (no unhandled-rejection crash observed).

### Task 15 — Complete regression → `RESOLVED_AND_VERIFIED`
See §4. **0 failed, 0 skipped, 0 disabled.**

### Task 16 — Final scorecard → §6 (`87/100` internal; independent readiness separate)

### Task 17 — Final documentation → `RESOLVED_AND_VERIFIED`
Created: `ROUND_4_FINAL_REPORT.md`, `FINAL_DEPENDENCY_REVIEW.md`,
`BROWSER_TEST_REPORT.md`, `POSTGRES_INTEGRATION_REPORT.md`,
`LIGHTHOUSE_REPORT.md`, `ACCESSIBILITY_REPORT.md`.
Updated: `FINAL_AUDIT_REPORT.md`, `PROGRESS_TRACKER.md`, `RISK_REGISTER.md`,
`RELEASE_CHECKLIST.md`, `EXTERNAL_REVIEW_REGISTER.md`.

---

## 4. Regression results (Task 15)

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | **PASS** (exit 0) |
| Unit/integration suite | `npm test` | **16/16 files, 729 assertions, 0 failed** |
| SEO regression | `npm run seo-test` | **164 assertions, 0 failed** |
| API contract | `npm run contract-test` | **76 assertions, 0 failed** |
| Migration (SQLite) | `npm run migration-test` | **39 assertions, 0 failed** |
| Real PostgreSQL | `npm run postgres-test` | **43 checks, 0 failed** |
| Browser E2E | `npm run e2e:browser` | **213 assertions, 0 failed** |
| Lighthouse | `npm run e2e:full` | **8/8 pages, all four categories 100** |
| Production build | `npm run build` | **PASS** (~103 kB shared JS, middleware 303 kB) |
| Dependency audit | `npm audit` | **6 high, 0 moderate, 0 critical** (triaged, no reachable path) |

**Totals:** 16 test files · **729** automated assertions · **213** browser
assertions · **43** Postgres checks · **164** SEO assertions · **8** Lighthouse
audits. **Failed: 0. Skipped: 0. Disabled: 0.**

---

## 5. What genuinely improved (evidence-backed)

- Real browser verification replaced "verified by inspection" for navigation,
  auth, dashboard, 404, responsiveness and console hygiene.
- A real PostgreSQL engine replaced SQLite-only assumptions for schema,
  constraints, the rate-limit RPC, backup/restore and rollback.
- Lighthouse measured what was previously unmeasured; accessibility moved from
  98 to 100 by fixing real heading-order defects.
- The distributed limiter's failure and recovery behaviour is now asserted, not
  assumed.
- Dependency risk is documented per-advisory with exploitability proof and a
  concrete upgrade gate.

## 6. Final software-quality scorecard (Task 16)

Rubric is the **original** one; maxima sum to exactly **100**. Weights were not
changed.

| Category | Max | R3 | **R4** | Basis for the R4 change |
|---|--:|--:|--:|---|
| Application Security | 20 | 17 | **17** | Browser-asserted CSP/headers + 0 violations and 57 auth assertions strengthen evidence, but no pen-test, `unsafe-inline` remains, 6 advisories open, custom auth unreviewed. |
| Reliability & Data Integrity | 20 | 15 | **17** | +Real-Postgres proof (43 checks), reproducible migrations, backup/restore, rollback, limiter failure recovery. Caps: derived (non-double-entry) ledger, unstamped prod baseline, no CI. |
| Legal & Business Transparency | 15 | 12 | **12** | No change — legal drafts/placeholders still pending external review. |
| Feature Completeness | 10 | 9 | **9** | No change. |
| API Documentation | 10 | 9 | **9** | OpenAPI + drift test unchanged. |
| UI/UX | 10 | 9 | **9** | No redesign by instruction; semantic/contrast fixes only. |
| Performance | 5 | 4 | **5** | +Real Lighthouse lab: 100 on 8 pages, LCP 716–983 ms, CLS ≤0.059. Cap note: field CWV/INP unmeasured. |
| SEO | 5 | 5 | **5** | Unchanged; 164 assertions still green; deeper SEO scorecard stays 78/100 (denominator 100). |
| Accessibility | 5 | 4 | **4** | +axe 0 serious/critical (16 pages) and Lighthouse 100, but formal WCAG 2.2 AA certification is still external. |
| **TOTAL** | **100** | **84** | **87** | Internal software evidence only. |

### Two separate assessments (required by the brief)

1. **Internal software engineering quality: 87/100.** Evidence in this report,
   reproducible from the repository.
2. **Independent financial, legal and operational readiness: NOT VERIFIED.**
   It is **not** scored as a number and **cannot** be raised by internal tests.
   Open: legal classification, custody/key management, double-entry accounting,
   reconciliation, privacy, AML/KYC, penetration test, on-chain settlement
   review, formal WCAG audit, and an independent auth review (XR-01…XR-11).

**100/100 is deliberately not awarded.**

---

## 7. Remaining blockers (honest)

| ID | Blocker | Status |
|---|---|---|
| ISS-01 / XR-* | 6 high advisories (upstream zod/Prisma majors) | `BLOCKED` (upstream) / controls `RESOLVED_AND_VERIFIED` |
| XR-01…XR-09 | Accounting, custody, legal, privacy, AML, pen-test, on-chain | `EXTERNAL_REVIEW_REQUIRED` |
| XR-10 | Formal WCAG 2.2 AA certification | `EXTERNAL_REVIEW_REQUIRED` |
| XR-11 | Independent review of custom auth/session/2FA | `EXTERNAL_REVIEW_REQUIRED` |
| ISS-03 | Production `_prisma_migrations` baseline not stamped | `PARTIALLY_RESOLVED` |
| ISS-05 / R-25 | No external error tracker/alerting | `BLOCKED` (authorisation) |
| ISS-12 / R-23 | No CI / version control in this folder | `BLOCKED` (no CI) |
| R-21 | Round-3 deploy despite restriction | `PARTIALLY_RESOLVED` (recorded; gate still needed) |

## 8. Explicit non-claims

- No "certified", "audited", "pen-tested", "WCAG-compliant", "unhackable" or
  uptime guarantee.
- No field Core Web Vitals or INP claim.
- No invented merchants, volume, reviews, rankings, partnerships or uptime.
- No claim that legal, custody, accounting or AML obligations are satisfied.
- No claim that 87/100 means production-ready.

---

## Deployment Status

- **Deployed this round?** **NO.**
- **Target (unchanged, not used this round):** Cloudflare Workers via OpenNext —
  worker `cryptopay`, account `913aeea009c2973606d487abc57d6f68`.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Rollback target (if ever needed):** `e5bb3b26-d731-4683-a9a3-49fb431c7dd7`.
- **Local vs live:** **local is ahead** — Round-4 changes are undeployed.
- **Pending production actions:** none performed or scheduled; the only pending
  data action is stamping the migration baseline in an approved maintenance
  window.
- **Production DB:** **not modified.**
- **Live financial operations:** **none.**
- **Rollback pointer:** `docs/deployment/ROLLBACK_PLAN.md`.