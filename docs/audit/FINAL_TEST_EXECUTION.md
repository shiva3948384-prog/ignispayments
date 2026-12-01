# FINAL — Test execution record

Environment: **Windows 10.0.26200**, **Node v24.14.0**, **npm 11.21.2**.
All commands run from the repository root with isolated synthetic configuration.
Every row below was produced by the command shown; nothing is reconstructed from
memory. Sanitized outputs live in `docs/audit/evidence/final/` and are checked by
`scripts/audit/verify-evidence.mjs`.

## Summary

| # | Command | Exit | Result | Evidence |
|---|---|---|---|---|
| 1 | `npm run typecheck` | 0 | clean | `evidence/final/typecheck.txt` |
| 2 | `npm test` | 0 | **20 / 20 files**, **1,196 assertions**, 0 failed | `evidence/final/npm-test.txt` |
| 3 | `npm run test:audit` | 0 | **13 / 13 suites**, **680 assertions**, 0 failed (3.7 s) | `evidence/final/test-audit.txt` |
| 4 | `npm run postgres-test` | 0 | **52 passed**, 0 failed | `evidence/final/postgres-test.txt` |
| 5 | `npm run test:postgres:round3` | 0 | **152 passed**, 0 failed | `evidence/final/postgres-round3.txt` |
| 6 | `npm run build` | 0 | compiled, 78 static pages | `evidence/final/build.txt` |
| 7 | `npm run cf:build` | 0 | `OpenNext build complete` | `evidence/final/cf-build.txt` |
| 8 | `npm run e2e:browser` | 0 | **218 / 218** browser assertions, 0 failed | `evidence/final/browser-e2e.txt` |
| 9 | `npm audit --omit=dev --json` | 1 | **6 high**, 0 critical production vulnerabilities | `evidence/final/npm-audit.json` |
| 10 | Redis integration | — | **NOT RUN** | see blocker below |

Assertions are reported **per run** and are not summed into a single "unique"
number: the suites overlap in subject matter but execute independently.
Distinct new coverage added this round: the safety guard is now executed by the
worker bootstrap and by the two money harnesses (see below), so `test:audit`
genuinely exercises it.

## This round's changes and the tests that cover them

| Change | How it is covered |
|---|---|
| `.gitignore` evidence negation | `git check-ignore` + staged index (8 files entered the index) + `verify-evidence.mjs` |
| Safety guard in `scripts/watcher.ts` | `scripts/audit/safety-config.ts` (40 assertions) exercises the same `inspectSafety`; the worker preflight is an explicit `AUDIT_SIMULATION=1` gate |
| Safety guard in `postgres-round3.ts` | `npm run test:postgres:round3` runs the guard then 152 assertions |
| Safety guard in `mass-payouts-http.ts` | included in `npm run test:audit` (13/13) |
| `final-evidence.mjs` / `verify-evidence.mjs` | produced and verified 10 manifest entries |

## Audit suites inside command 3

| Suite | Assertions | Result |
|---|---|---|
| `fee-policy-validation.ts` | 56 | pass |
| `currency-matrix.ts` | — | pass |
| `changenow-simulation.ts` | — | pass |
| `changenow-lifecycle.ts` | — | pass |
| `accounting-integrity.ts` | — | pass |
| `auto-withdrawal-race.ts` | 19 | pass |
| `refund-race.ts` | 19 | pass |
| `mass-payouts-http.ts` | — | pass |
| `persistent-accounting-model.ts` | 47 | pass |
| `webhook-replay.ts` | 41 | pass |
| `safety-config.ts` | 40 | pass |
| `pricing-consistency.ts` | 56 | pass |
| `currency-capability-r3.ts` | 47 | pass |
| **Total** | **680** | **pass** |

(Blank assertion cells mean the suite prints a different summary shape; the
suite still exited 0. The 680 total is the sum of the `N passed` lines.)

## PostgreSQL harness (command 5)

Embedded PostgreSQL on `127.0.0.1:55434`, disposable data dir
`.e2e/pgdata-round3`, applies the production baseline plus the audit-only
`prisma/audit-round3/0001_audit_journal.sql`. Sections: chart of accounts,
journal integrity, restart, F-06/F-07/F-08/F-09 races, mass-payout sizes,
NEW-01 queue compensation, provider uncertainty, NEW-02 replay uniqueness,
trial balance + 7/7 merchant reconciliation. Result **152 passed, 0 failed**.

## Browser E2E (command 8)

Headless Microsoft Edge (Chromium) via `playwright-core`, production build on
`127.0.0.1:3100`, synthetic SQLite, offline mock storage. **218/218 passed** —
public pages, auth, a11y (serious/critical = 0), responsive 320/360/390/414/768/
1024 px, no console errors, no failed requests, no CSP violations.
**Limitation:** this does not script a full checkout→payment→payout lifecycle.

## Dependency audit (command 9)

`npm audit --omit=dev` reports 6 high production vulnerabilities: `zod`
(memory exhaustion), `@ton/ton` (via zod), `effect` (ReDoS), `deepmerge-ts`
(stack exhaustion), `prisma` and `@prisma/config` (transitive). Critical: 0.
Reported, not silently patched (see `FINAL_UNRESOLVED_RISKS.md`).

## Redis — NOT RUN

**Exact blocker:** no Redis client or server dependency in `package.json`, and
no `redis-server`, `redis-cli` or `docker` binary on the host. The queue
(`src/lib/payouts/payout.worker.ts`) is explicitly in-memory by design. The
equivalent idempotency/lease/compensation guarantees are proven on PostgreSQL
(F-06/F-07/F-08/F-09, NEW-01, NEW-02). In-memory queue tests are **not**
relabelled as persistent Redis integration.

## GitHub CI — NOT VERIFIED remotely

`.github/workflows/ci.yml` defines five jobs (test, build, edge, database,
docker). Only local runs were possible: `gh` CLI is not installed and `master`
is a protected branch requiring a PR + 5 status checks. Local results above are
not a claim that remote CI passed.

## Reproduction

```
npm run typecheck
npm test
npm run test:audit
npm run postgres-test
npm run test:postgres:round3
npm run build
npm run cf:build
npm run e2e:browser
npm audit --omit=dev --json
node scripts/audit/final-evidence.mjs
node scripts/audit/verify-evidence.mjs
```
