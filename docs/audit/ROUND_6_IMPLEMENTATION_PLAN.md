# IgnisPayments — Round 6 Implementation Plan

**Round:** 6 — final technical closure & verification
**Date:** 2026-11-29
**Mode:** isolated verification round. **No production deployment, no production
database change, no live financial operation, no credential access.**

**Status vocabulary:** `RESOLVED_AND_VERIFIED` · `IMPLEMENTED` ·
`PARTIALLY_RESOLVED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED` ·
`FIELD_DATA_UNAVAILABLE` · `DEFERRED`.

This plan is built from a **fresh re-verification** of the working tree, the
saved artifacts and a new `npm audit` run. It deliberately excludes every item
Round 5 already closed. Only genuinely open work is listed.

---

## 0. Baseline re-verified before any change (Round 6, Task 1)

| Gate | Observed value | How it was observed |
|---|---|---|
| Local git | `master`, 3 commits, **no remote**, clean tree | `git log`, `git remote -v`, `git status` |
| Tracked files | 391 | `git ls-files` |
| TypeScript | clean | `npm run typecheck` |
| Offline suite | **17 files** | `npm test` (counted from run output) |
| Browser E2E | **217 assertions** | `.e2e/browser-results.json` + Round-5 run |
| Real PostgreSQL | **51 checks** | `scripts/postgres-integration.mjs` |
| HTTP rate limit (mock store) | **25/25** | `scripts/ratelimit-http-e2e.mjs` |
| Isolation guard | **42/42** | `scripts/isolation-test.mjs` |
| SEO | **164/164** | `scripts/seo-test.ts` |
| Lighthouse (median of 3) | **16/16 combos**, mobile-home 99.5 | `docs/performance/LIGHTHOUSE_REPORT.md` §7 |
| Dependency advisories | **6 high / 0 moderate / 0 critical** | `npm audit --json` (Round 6 re-run) |
| Live Worker | `6976cdda-32bf-4670-be49-abfad6673149` | deployment docs |

The saved artifacts are internally consistent with the Round-5 report. Round 6
re-runs them rather than trusting them.

---

## 1. Genuinely unresolved technical issues (Round-6 inventory)

| ID | Area | Finding | Severity | Why it is still open |
|---|---|---|---|---|
| R6-F01 | CSP | `script-src 'self' 'unsafe-inline'` is still required by Next.js's inline hydration bootstrap. The **provenance** of every inline script is asserted only indirectly (zero violations), not structurally. | LOW–MED | Nonce forces dynamic rendering (loses static/edge caching); hashing Next's per-page RSC payload is not stable. Need evidence + a regression guard rather than a policy change. |
| R6-F02 | Dependencies | 6 high advisories remain, collapsing to two roots: `zod < 4.6.6` (pinned by `@ton/ton@16.3.0`) and the `prisma@6` → `@prisma/config` chain (`deepmerge-ts`, `effect`). | MED | Upstream pins / major migration. Need a fresh per-advisory re-assessment and an explicit status per advisory, not another repeat experiment. |
| R6-F03 | Rate limiting | The HTTP-level limiter proof used an **in-memory PostgREST double**; the real `rate_limit_hit` SQL was verified separately with `pg`. There is no combined test where the app instances talk HTTP → real PostgreSQL. | MED | New combined harness required. |
| R6-F04 | Isolation | `assertIsolatedDatabase()` is **opt-in per harness**. Only the E2E and rate-limit harnesses call it. A new harness could omit it. | MED | Guard the wiring itself and expand the isolation suite. |
| R6-F05 | Reporting | Lighthouse is reported as “16/16 combos” (median-of-3 mobile+desktop) and “8/8 combos” (`verify` single-run mobile). The aggregate automated-assertion count is missing. | LOW | Measurement/reporting inconsistency; no product defect. |
| R6-F06 | Reporting | Mobile-home Performance is **99.5** in the median run but renders as **99** in single-run output; rounding is not explained. | LOW | Explain raw vs displayed score with artifact evidence. |
| R6-F07 | Docs | `ROUND_5_IMPLEMENTATION_PLAN.md` §4.1 still says the isolation guard has **29** assertions (actual 42). `FINAL_DEPENDENCY_REVIEW.md` Deployment Status still says “Round 4”. | LOW | Stale document text (already-corrected numbers in most other docs). |
| R6-F08 | Performance | Field Core Web Vitals / real-user INP are unavailable (no RUM). | LOW | `FIELD_DATA_UNAVAILABLE`; cannot be created locally. |
| R6-F09 | Database | Production `_prisma_migrations` baseline is still unstamped. | MED | Requires an approved operator maintenance window; must not be done here. |
| R6-F10 | Governance | No remote CI / branch protection; local-only repo. | MED | Operator decision; no push allowed in this round. |

Carried-over **external** requirements (not internal work): XR-01 ... XR-11
(legal, identity, privacy, AML/KYC, accounting, custody, pen-test, on-chain
settlement, WCAG, independent auth review). Authoritative register:
`docs/audit/EXTERNAL_REVIEW_REGISTER.md`.

---

## 2. Authorized work for Round 6 (no repeats)

1. **Task 2** — fresh per-advisory re-assessment; apply only safe in-range
   patches (verified); record one status per advisory.
2. **Task 3** — extract the actual inline-script provenance from the built
   production HTML; add a browser regression guard that every inline script is
   Next's bootstrap; document why nonce/hash remain incompatible; keep the
   issue open if the policy cannot tighten safely.
3. **Task 4** — expand the isolation guard: every harness that starts an app or
   a database must call `assertIsolatedDatabase`; verification chain must contain
   no deploy command; no remote/hooks; env inheritance checks.
4. **Task 5** — new **real-PostgreSQL rate-limiter HTTP integration**: throw-away
   Postgres + a thin PostgREST protocol shim that executes the real
   `rate_limit_hit` SQL, two app instances, concurrency, expiry, isolation,
   failure and recovery, cleanup.
5. **Task 6** — one canonical measurement table: per-suite counts, unique total,
   and the Lighthouse suite taxonomy.
6. **Task 7** — preserve and re-verify Lighthouse numbers; representative rerun;
   raw-vs-rounded explanation; field data stays `FIELD_DATA_UNAVAILABLE`.
7. **Task 8** — rerun accessibility/browser checks; no UI redesign.
8. **Task 9** — inspect and assert local CI/release safety properties.
9. **Task 10** — full regression; no test disabled, skipped or suppressed.
10. **Tasks 11–12** — scorecard (increase only on genuine evidence, otherwise
    stay at 89) and closure documents.

## 3. Explicitly out of scope

- No production deploy, `cf:deploy`, `wrangler deploy`, or Worker upload.
- No production DB read/write, no baseline stamp on production.
- No live payment/withdrawal/refund/swap/sweep/settlement.
- No real mnemonic/key/credential access; only the public BIP-39 test vector.
- No remote git creation/push; no external service activation.
- No dependency `--force`/override that changes a financial library's resolution
  without an independent review.

## 4. Execution addendum (post-plan)

During execution two items changed shape and one was newly discovered:

- **R6-F11 (new, `RESOLVED_AND_VERIFIED`):** `next build`'s internal type-check
  was observed overflowing the default Node stack intermittently
  (`Maximum call stack size exceeded`). Round 5 had hardened only `npm run
  typecheck`. All build entrypoints now run Next with `--stack-size=8192`, and
  the isolation guard asserts it.
- **R6-F03 / F04 / F05 / F06 / F07 closed:** real-Postgres HTTP limiter (24/24),
  universal guard wiring (59 assertions), measurement taxonomy, raw-vs-rounded
  explanation, and stale-doc fixes.
- **R6-F02 statuses recorded per advisory:** `zod`/`@ton/ton`
  `UPSTREAM_BLOCKED`; the Prisma chain `DEFERRED`; `npm audit fix` explicitly
  rejected (it proposes a Prisma downgrade).

Final evidence and statuses: `docs/audit/ROUND_6_FINAL_REPORT.md`.

---

- **Deployed this round?** **NO** (planning document; Round 6 is no-deploy).
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not contacted or modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.