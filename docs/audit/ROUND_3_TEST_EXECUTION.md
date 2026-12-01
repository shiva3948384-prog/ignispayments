# Round 3 — Test execution record

Environment: Windows 10.0.26200, **Node v24.14.0**, **npm 11.21.2**.
All commands run from the repository root with synthetic/isolated configuration.
Every result below was produced by the command shown; nothing is asserted from
memory.

## Summary

| # | Command | Exit | Result | Evidence |
|---|---|---|---|---|
| 1 | `npm run typecheck` | 0 | clean | `evidence/round3/typecheck.log` |
| 2 | `npm test` | 0 | **20 / 20 files**, **1,196 assertions** | `evidence/round3/npm-test.log` |
| 3 | `npm run test:audit` | 0 | **13 / 13 suites**, **680 assertions** (449 Round 2 + 231 Round 3) | `evidence/round3/test-audit.log` |
| 4 | `npm run postgres-test` | 0 | **52 assertions** | `evidence/round3/postgres-test.log` |
| 5 | `npm run test:postgres:round3` | 0 | **152 assertions** | `evidence/round3/postgres-round3.log` |
| 6 | `npm run build` | 0 | compiled, 78 static pages | `evidence/round3/build.log` |
| 7 | `npm run cf:build` | 0 | `OpenNext build complete.` | `evidence/round3/cf-build.log` |
| 8 | `npm run e2e:browser` | 0 | **218 / 218 browser assertions** | `evidence/round3/browser-e2e.log` |
| 9 | Redis integration | — | **NOT RUN** | see blocker below |

Assertions are **not** summed across commands: `npm test`, `test:audit`,
`postgres-test`, the Round 3 PostgreSQL harness and the browser suite are
distinct runs with overlapping subject matter but separate assertions.

## Round 3 audit suites (inside command 3)

| Suite | Assertions | Result |
|---|---|---|
| `persistent-accounting-model.ts` | 47 | pass |
| `webhook-replay.ts` | 41 | pass |
| `safety-config.ts` | 40 | pass |
| `pricing-consistency.ts` | 56 | pass |
| `currency-capability-r3.ts` | 47 | pass |
| **Round 3 subtotal** | **231** | **pass** |
| Round 2 suites (8) | 449 | pass |
| **Total** | **680** | **pass** |

## PostgreSQL harness (command 5)

Embedded PostgreSQL on `127.0.0.1:55434`, disposable data directory
`.e2e/pgdata-round3`. Sections executed:

1. chart of accounts (14 accounts, 14 categories, NUMERIC money)
2. journal: balanced, immutable, idempotent
3. restart / reconnect persistence
4. F-06 duplicate withdrawal
5. F-07 automatic payout allocation
6. F-08 operator profit forwarding
7. F-09 refund concurrency
8. mass payouts: sizes, persistence, fee snapshot
9. NEW-01 mass-payout queue compensation
10. provider uncertainty reconciliation
11. NEW-02 webhook replay protection
12. reconciliation: trial balance + 7/7 merchants

Result: **152 passed, 0 failed**. Evidence JSON:
`evidence/round3/round3-postgres-evidence.json`.

## Browser E2E (command 8)

Headless Microsoft Edge (Chromium) via `playwright-core`, production build served
from `127.0.0.1:3100` with a synthetic SQLite database and an offline mock
storage service. Result: **218 / 218 passed, 0 failed** — public pages, auth,
a11y (serious/critical violations = 0), responsive layouts at 320/360/390/414/
768/1024 px, no console errors, no failed network requests, no CSP violations.

## Redis — NOT RUN

**Exact blocker:** this repository has **no Redis client or server dependency**
and the host has **no `redis-server`, `redis-cli` or `docker` binary** installed.
The queue path (`src/lib/payouts/payout.worker.ts`) is explicitly in-memory by
design (`resilience.ts`: “dependency-free (no Redis)”; `payouts/types.ts`:
“without BullMQ/Redis installed”). There is therefore no Redis-backed component
to exercise. The equivalent idempotency/concurrency guarantees are proven on
PostgreSQL (F-06/F-07/F-08/F-09, NEW-01, NEW-02).

## Notes on evidence files

PowerShell captured the raw output as UTF-16LE. `scripts/audit/sanitize-evidence.mjs`
decodes by BOM, normalises the console’s check-mark mojibake, redacts secret
shapes, and writes UTF-8 copies to `docs/audit/evidence/round3/`. The raw
`.e2e/` directory is git-ignored.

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
```