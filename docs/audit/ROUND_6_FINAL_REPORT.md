# IgnisPayments — Round 6 Final Report

**Round:** 6 — final technical closure & verification
**Date:** 2026-11-29
**Mode:** isolated verification round. **No production deployment, no production
database change, no live financial operation, no credential access.**

**Status vocabulary:** `RESOLVED_AND_VERIFIED` · `IMPLEMENTED` ·
`PARTIALLY_RESOLVED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED` ·
`FIELD_DATA_UNAVAILABLE` · `DEFERRED`.

![status](https://img.shields.io/badge/status-CLOSED__FOR__INTERNAL__VERIFICATION-brightgreen)

---

## 1. Executive summary

Round 6 was a **closure and verification** round: it did not re-list completed
work, and it changed no application behaviour, architecture, design, branding,
pricing or business rule. It converted two previously indirect proofs into
end-to-end evidence, enforced an existing guard universally, re-assessed every
remaining dependency advisory, fixed a real (intermittent) build-reliability
defect, and re-ran the entire gate.

| Headline | Result |
|---|---|
| Full `npm run verify` | **PASS (exit 0)** — typecheck → 17 offline files → Postgres → HTTP rate limit → **real-Postgres rate limit** → build → browser + Lighthouse |
| Offline unit/integration | **831 assertions / 17 files**, 0 failed |
| Browser E2E | **218 / 218**, 0 failed, 0 skipped |
| Real PostgreSQL | **52 / 52** |
| Rate-limit HTTP (mock store) | **25 / 25** |
| Rate-limit HTTP → **real PostgreSQL** | **24 / 24** (new) |
| SEO | **164 / 164** |
| Lighthouse | **16 / 16** combos (median of 3, mobile+desktop); **8 / 8** single-run mobile |
| `npm audit` | 6 high, 0 moderate, 0 critical (639 deps) — per-advisory status recorded |
| Tests disabled/skipped/suppressed | **none** |
| Internal score | **89 / 100 (unchanged)** — no cap removed |
| Deployed | **NO** |

---

## 2. Task 1 — Round 5 evidence verification

`git log` shows the local-only chain `49e63d4 → dc5dcc1 → 64fb980` on `master`,
with **no remote** and a clean tree. The saved artifacts matched the Round-5
report. Re-running them produced the numbers in §3. The only drift found was
documentation-level (a stale `29` in the Round-5 plan; two docs still labelled
"Round 4/5") — corrected in this round.

Plan for the round: `docs/audit/ROUND_6_IMPLEMENTATION_PLAN.md`.

---

## 3. Canonical measurement table (Task 6)

The Round-5 reports mixed several different measurements (a single-run Lighthouse
count, a median-of-3 count, and an offline assertion count). Round 6 separates
them explicitly so the same number is never double-counted.

| Suite | Command | Count | Notes |
|---|---|---:|---|
| Offline unit/integration | `npm test` | **831** (17 files) | includes the isolation guard |
| — Isolation guard | `npm run isolation-test` | **60** | subset of the 17 files |
| — Migration (SQLite) | `npm run migration-test` | 39 | subset |
| — Contract drift | `npm run contract-test` | 76 | subset |
| — SEO | `npm run seo-test` | 164 | subset |
| Browser E2E | `npm run e2e:browser` | **218** | separate process |
| Real PostgreSQL | `npm run postgres-test` | **52** | separate |
| Rate-limit HTTP (mock) | `npm run ratelimit-http-test` | **25** | separate |
| Rate-limit HTTP → real PG | `npm run ratelimit-pg-test` | **24** | separate (new) |
| Lighthouse — median of 3 | `npm run lighthouse:multi` | **16/16 combos** | 8 pages × {mobile, desktop} × 3 runs |
| Lighthouse — single run | `npm run e2e:full` | **8/8 combos** | 8 pages × mobile × 1 run |

**Why "16/16" and "8/8" are both correct.** They are different configurations:
`lighthouse:multi` audits 8 pages in **two** form factors with **3 runs each**
(16 combos, authoritative); `verify`/`e2e:full` audits 8 pages in **mobile only**
with **1 run** (8 combos, smoke-level). They are not a contradiction and are not
summed together. Per-suite counts above are never added across rows that overlap
(e.g. SEO 164 is already inside the 831).

---

## 4. Task 2 — dependency advisories (per-advisory)

`npm audit` (fresh run, also `--omit=dev`) = **6 high, 0 moderate, 0 critical**.
All six were re-checked against the live advisory DB. Full detail in
`docs/security/FINAL_DEPENDENCY_REVIEW.md` §11.

| # | Package | Installed | First patched | Remediation | Status |
|---|---|---|---:|---|---|
| 1 | `zod` | 3.25.76 | 4.6.6 | zod-4 major; `@ton/ton@16.3.0` (latest) pins `zod ^3.21.4` | **UPSTREAM_BLOCKED** |
| 2 | `@ton/ton` | 16.3.0 | — | none until it allows zod 4 | **UPSTREAM_BLOCKED** |
| 3 | `prisma` | 6.19.3 | 7.10.1 | Prisma-7 major migration | **DEFERRED** |
| 4 | `@prisma/config` | 6.19.3 | (follows prisma) | ships with Prisma 7 | **DEFERRED** |
| 5 | `deepmerge-ts` | 7.1.5 | 8.0.0 | transitive, pinned by `@prisma/config` 6.x | **DEFERRED** |
| 6 | `effect` | 3.21.0 | >3.22.0 | transitive, pinned by `@prisma/config` 6.x | **DEFERRED** |

**`npm audit fix` rejected.** `npm audit fix --dry-run` proposes **downgrading
`prisma` 6.19.3 → 6.12.0** (removes 26 packages, changes 8) to dodge the advisory
range — not a remediation. It was not run; no `--force` and no overrides were
added. **Note:** even `@prisma/config@7.10.1` still pins `effect@3.20.0`
(inside `<=3.22.0`), so the Prisma-7 migration may not clear advisory #6 on its
own — to be re-checked during that migration.

**Exposure (unchanged):** the four Prisma-chain packages are build/CLI-time only
(the Worker uses PostgREST, not Prisma engines); `zod` is reachable only through
`@ton/ton` TON address parsing under a 1 MB body cap, with no attacker-controlled
unconstrained array schema. No reported code path is reachable at runtime.

**Safe update applied:** `wrangler 4.169.0 → 4.169.1` (devDependency, no
advisory, unrelated to the six).

---

## 5. Task 3 — CSP final review

A structural review replaced the previous "indirect" justification of
`script-src 'unsafe-inline'`.

**Static scan of the production build** (22 HTML documents): **464** inline
scripts = **440** Next RSC bootstrap (`__next_f`) + **24** `application/ld+json`
blocks + **0** others. There is no app-authored inline executable JS.

**Browser guard (new):** `e2e-browser.mjs` enumerates `script:not([src])` on all
14 public pages and fails unless each is the Next bootstrap or a parsable
JSON-LD block. Browser suite → **218/218**, **0 CSP violations**.

**Nonce/hash remain incompatible:** nonce forces dynamic rendering (loses
static/edge caching and adds LCP/TTFB cost); hashing 440 per-page, per-build RSC
chunks is not stable and would need `'strict-dynamic'` (itself a relaxation).
Decision: keep the policy, now guarded. Status stays `PARTIALLY_RESOLVED`. Detail:
`docs/security/CSP_EVALUATION.md` §10.

---

## 6. Task 4 — environment isolation & secret hygiene

No secret value was read or printed. Improvements:

- `e2e-run.mjs` imported `assertIsolatedDatabase` but **never called it** — now
  it does (via `baseEnv()`).
- `ratelimit-http-e2e.mjs` and `postgres-integration.mjs` now call the guard too.
- New `ratelimit-postgres-e2e.mjs` calls it before starting either instance.
- `scripts/isolation-test.mjs` now **statically asserts** that every app/DB
  harness imports the helper **and calls** it, and that no `verify`/`build`
  script and no CI step invokes a deploy — **60 assertions** (was 42).

Detail: `docs/testing/ENVIRONMENT_ISOLATION_REPORT.md`.

---

## 7. Task 5 — real-PostgreSQL rate-limit integration

New `scripts/ratelimit-postgres-e2e.mjs`: throw-away `embedded-postgres` +
real `rate_limit_hit` SQL + a thin PostgREST-protocol shim + **two** real Next
instances over HTTP. Proves normal traffic, limit + `Retry-After`, client
isolation, cross-instance sharing, exact concurrency (20 of 45), fail-safe
fallback, recovery and window expiry — **24/24**. Wired into `npm run verify`.
Detail: `docs/testing/RATE_LIMIT_POSTGRES_E2E_REPORT.md`.

---

## 8. Task 7 — performance

`npm run lighthouse:multi` (median of 3, mobile+desktop) → **16/16**, every
category **100** on every page. Mobile homepage median **100** (TBT **15 ms**),
up from the Round-5 median **99.5** (TBT ≈ 65 ms); this is lab noise around the
rounding boundary, **not** an application change. Single-run mobile suite → **8/8**.
Field CWV / INP remain **`FIELD_DATA_UNAVAILABLE`**. Detail:
`docs/performance/LIGHTHOUSE_REPORT.md` §8.

---

## 9. Task 8 — accessibility / UI

No UI redesign. The real browser suite re-ran: axe serious/critical = **0** on all
16 pages, heading order never skips, live-region login errors announced,
responsive at 320–1920 px, no-horizontal-overflow, 24×24 targets — **218/218**.
Detail: `docs/testing/BROWSER_TEST_REPORT.md`.

---

## 10. Task 9 — local CI & release safety

- Local-only repo, `master`, **no remote**; no push is possible from the tool.
- `deploy-cloudflare.yml` is `workflow_dispatch`-only with a typed `DEPLOY`
  confirmation; `ci.yml` never deploys (dry-run only) and never sets
  `CLOUDFLARE_API_TOKEN`.
- New guard assertions: no `verify`/`build` script contains a deploy command; CI
  does not invoke `cf:deploy`; `verify` includes both rate-limit harnesses and
  the Postgres harness.
- **New local deploy confirmation gate:** `npm run cf:deploy` now runs
  `scripts/require-deploy-confirmation.mjs` first and refuses to build/upload
  unless `IGNIS_CONFIRM_DEPLOY=DEPLOY` is set (guard-tested). This blocks an
  accidental local keystroke from reaching production; the GitHub path is
  unchanged (already `workflow_dispatch` + typed `DEPLOY`).
- **New reliability fix (R6-F11):** `next build`'s internal type-check was
  observed overflowing the default Node stack (`Maximum call stack size
  exceeded`) **intermittently**; Round 5 had hardened only `npm run typecheck`.
  All build entrypoints now run Next with `--stack-size=8192`
  (`build`, `build:next`, `build:prod`), and the guard asserts it. This is the
  only build-script change in the round; it disables no check.

---

## 11. Task 10 — full regression

`npm run verify` was run end to end and **passed (exit 0)**:

```
typecheck (clean)
→ npm test                       17/17 files, 831 assertions
→ postgres-test                  52/52
→ ratelimit-http-test            25/25
→ ratelimit-pg-test              24/24   (new)
→ build                          PASS
→ e2e:full                       browser 218/218 + Lighthouse 8/8
```

No test was disabled, skipped, or suppressed. `.e2e/round6-verify2.log` holds the
full transcript.

---

## 12. Task 11 — scorecard (rubric preserved)

The scoring rubric is **unchanged**. Round 6 raises **no** category: it produced
stronger evidence for already-credited capabilities (HTTP → real-PostgreSQL
limiting; CSP provenance) but removed no cap (no pen-test, `script-src
'unsafe-inline'`, zod/Prisma majors deferred, governance still not enforced,
external reviews open). Internal score stays **89/100**. The R5→R6 column and
rationale are in `docs/audit/FINAL_AUDIT_REPORT.md` §5.

---

## 13. What remains genuinely open

| Ref | Issue | Status |
|---|---|---|
| R6-F02 | zod 4 major (via `@ton/ton`) | `UPSTREAM_BLOCKED` |
| R6-F02 | Prisma 7 / `@prisma/config` chain | `DEFERRED` |
| R6-F01 | CSP `script-src 'unsafe-inline'` | `PARTIALLY_RESOLVED` (guarded) |
| R6-F08 | Field CWV / INP | `FIELD_DATA_UNAVAILABLE` |
| R6-F09 | Production `_prisma_migrations` baseline stamp | `BLOCKED` (approved window) |
| R6-F10 | Remote CI / branch protection | `BLOCKED` (operator decision) |
| — | External error tracker activation | `BLOCKED` (authorisation) |
| XR-01…XR-11 | Legal, custody, accounting, privacy, AML/KYC, pen-test, on-chain, WCAG, independent auth | `EXTERNAL_REVIEW_REQUIRED` (all open) |

R6-F11 (build stack overflow) is **`RESOLVED_AND_VERIFIED`**.
R6-F03/F04/F05/F06/F07 (rate-limit integration, guard wiring, measurement
inconsistency, rounding, stale docs) are **resolved**.

---

## 14. Files changed in Round 6

- Code/tests: `scripts/ratelimit-postgres-e2e.mjs` (new),
  `scripts/require-deploy-confirmation.mjs` (new),
  `scripts/e2e-browser.mjs`, `scripts/e2e-run.mjs`,
  `scripts/ratelimit-http-e2e.mjs`, `scripts/postgres-integration.mjs`,
  `scripts/isolation-test.mjs`, `package.json` (+ lockfile).
- New docs: `docs/audit/ROUND_6_IMPLEMENTATION_PLAN.md`,
  `docs/audit/ROUND_6_FINAL_REPORT.md`, `docs/audit/FINAL_REMAINING_ACTIONS.md`,
  `docs/testing/RATE_LIMIT_POSTGRES_E2E_REPORT.md`.
- Updated docs: `FINAL_AUDIT_REPORT.md`, `PROGRESS_TRACKER.md`,
  `RISK_REGISTER.md`, `ROUND_5_IMPLEMENTATION_PLAN.md`,
  `FINAL_DEPENDENCY_REVIEW.md`, `CSP_EVALUATION.md`,
  `ENVIRONMENT_ISOLATION_REPORT.md`, `LIGHTHOUSE_REPORT.md`,
  `BROWSER_TEST_REPORT.md`, `FINAL_SEO_REPORT.md`, `RELEASE_CHECKLIST.md`.

---

## Deployment Status

- **Deployed this round?** **NO** — Round 6 is an isolated verification round.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Rollback version:** `e5bb3b26-d731-4683-a9a3-49fb431c7dd7` (unchanged).
- **Production DB:** not contacted or modified.
- **Git:** local commits only; **no remote, no push**.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.