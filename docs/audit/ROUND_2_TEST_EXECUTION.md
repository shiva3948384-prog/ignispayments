# Round 2 — Test Execution Report

Every number below comes from a command that was actually run on this machine.
Where a suite could not run, it is marked **NOT RUN**. No two suites' counts are
summed across different commands ("combined inflated totals" are avoided).

Environment:

| Key | Value |
|---|---|
| OS | Microsoft Windows NT 10.0.26200.0 |
| Node | v24.14.0 |
| npm | 11.21.2 |
| Postgres | **absent** (`psql` not found; `127.0.0.1:5432` closed) |
| Redis | **absent** (`redis-cli` not found; `127.0.0.1:6379` closed) |
| Playwright / axe | **absent** |
| `DATABASE_URL` | not pointed at a disposable DB |

Logs committed under `docs/audit/logs/`.

---

## 1. Round 2 audit suites — `npm run test:audit`

Command: `npm run test:audit` (`node scripts/run-audit.mjs`)
Log: `docs/audit/logs/round2-audit.log`
Exit: **0**. Wall time: **≈ 2.5 s** (suites sum 1.7 s).

| # | Suite | Passed | Failed | Skipped |
|---|---|---|---|---|
| 1 | `scripts/audit/fee-policy-validation.ts` | 81 | 0 | 0 |
| 2 | `scripts/audit/currency-matrix.ts` | 44 | 0 | 0 |
| 3 | `scripts/audit/changenow-simulation.ts` | 45 | 0 | 0 |
| 4 | `scripts/audit/changenow-lifecycle.ts` | 44 | 0 | 0 |
| 5 | `scripts/audit/accounting-integrity.ts` | 50 | 0 | 0 |
| 6 | `scripts/audit/auto-withdrawal-race.ts` | 31 | 0 | 0 |
| 7 | `scripts/audit/refund-race.ts` | 19 | 0 | 0 |
| 8 | `scripts/audit/mass-payouts-http.ts` | 135 | 0 | 0 |
| | **Round 2 audit total** | **449** | **0** | **0** |

All eight suites passed on exit-code 0. No test was skipped or disabled.

## 2. Unit / integration suite — `npm test`

Command: `npm test` (`node scripts/run-tests.mjs`)
Log: `docs/audit/logs/round2-unit.log`
Exit: **0**. Wall time: **≈ 7.7 s**.
Result: **20 files, 1,196 assertions, 0 failed** (each file's own "N passed"
line; not a cross-run sum).

| File | Passed |
|---|---|
| isolation-test.mjs | 60 |
| env-test.ts | 20 |
| resilience-test.ts | 20 |
| admin-test.ts | 20 |
| captcha-test.ts | 18 |
| checkout-test.ts | 61 |
| pricing-test.ts | 30 |
| features-test.ts | 38 |
| security-test.ts | 46 |
| auth-test.ts | 69 |
| observability-test.ts | 121 |
| migration-test.ts | 39 |
| contract-test.ts | 76 |
| seo-test.ts | 164 |
| sweep-test.ts | 54 |
| tolerance-test.ts | 11 |
| autopayout-test.ts | 18 |
| fee-engine-test.ts | 82 |
| payouts-test.ts | 171 |
| swap-router-test.ts | 78 |
| **Total** | **1,196** |

## 3. Typecheck — `npm run typecheck`

Command: `npm run typecheck`
Log: `docs/audit/logs/round2-typecheck.log`
Exit: **0**, **0 errors**, ≈ 19.3 s.

This includes `worker.ts`, which Round 2 brought back under `tsc` by removing the
`@ts-nocheck` (F-20). `scripts/` remains excluded by `tsconfig.json` (audit
scripts run via `tsx`).

**CI-clean-checkout validation:** the generated `./.open-next/worker.js` only
exists after `cf:build`/`cf:typegen`, so it is absent in CI. The first push
failed CI on exactly this (`TS2307` on the two generated-module lines). The
typecheck was re-run **with `.open-next/` temporarily removed** and now exits
**0**, so CI will pass too. The two generated-module statements carry a scoped
`// @ts-ignore`; the rest of `worker.ts` is still type-checked. See
`ROUND_2_WORKER_COVERAGE.md` §2.

## 4. Smart contracts — `hardhat test`

Command: `npm test` (in `contracts/proposed`)
Log: `docs/audit/logs/round2-contracts.log`
Exit: **0**. Result: **18 passing** (1 s). Contracts are **UNAUDITED** and
**not deployed**.

## 5. Suites NOT RUN

| Suite | Command | Why NOT RUN |
|---|---|---|
| Postgres integration | `npm run postgres-test` | no Postgres available |
| Rate-limit (HTTP) | `npm run ratelimit-http-test` | needs a running app + limits store |
| Rate-limit (Postgres) | `npm run ratelimit-pg-test` | no Postgres |
| Webhook end-to-end | `npm run webhook-test` | creates DB rows; no DB |
| Watcher / chain | `npm run watcher-test`, `npm run chain-check` | needs live RPC + DB |
| Browser E2E | `npm run e2e:browser`, `npm run e2e:full` | Playwright/axe not installed |
| Cloudflare build/preview | `npm run cf:build` | long; not part of Round 2 scope |
| Disposable-DB journal validation | (proposed) | no disposable DB |

These are **NOT RUN**, never PASS. They must be executed against disposable
infrastructure before activation.

## 6. Reproduce

```
npm run typecheck
npm test
npm run test:audit
( cd contracts/proposed && npm test )
```

Expected: all exit 0; audit 449 assertions; unit 1,196 assertions; contracts 18.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
