# Test Execution Report

Every safe suite was executed on **2026-11-30** against the working tree (baseline commit `449f01e` + audit edits). Commands are reproducible from `cryptopay/`.

**Environment:** Windows 11, Node 24.14.0, npm, `tsx`, `next 15.5.29`, Prisma 6.19.3, OpenNext 1.20.19. `npm test` is fully offline (no `.env`, no DB, no network).

---

## 1. Summary

| # | Suite | Command | Result | Exit | Time |
|---|---|---|---|---|---|
| 1 | Typecheck | `npm run typecheck` | clean | 0 | 10.8 s |
| 2 | Unit/integration (20 files) | `npm test` | **All 20 test files passed** (1,194 assertions) | 0 | 32.8 s |
| 3 | Production build (Next) | `npm run build` | 78/78 static pages, middleware built | 0 | ~45 s (compile 20.4 s) |
| 4 | Cloudflare/OpenNext build | `npm run cf:build` | "OpenNext build complete", `.open-next/worker.js` | 0 | ~60 s |
| 5 | Proposed contracts (Hardhat) | `cd contracts/proposed && npx hardhat test` | **18 passing** | 0 | ~2 s (compile 23 files) |
| 6 | Fee policy proof | `npx tsx scripts/audit/fee-policy-validation.ts` | **64 / 0** | 0 | 0.2 s |
| 7 | Fee engine regression | `npx tsx scripts/fee-engine-test.ts` | **80 / 0** | 0 | 0.2 s |
| 8 | Mass payouts (unit) | `npx tsx scripts/payouts-test.ts` | **171 / 0** | 0 | 0.4 s |
| 9 | Mass payouts (HTTP) | `npx tsx scripts/audit/mass-payouts-http.ts` | **108 / 0** | 0 | 0.8 s |
| 10 | ChangeNOW/1inch simulation | `npx tsx scripts/audit/changenow-simulation.ts` | **45 / 0** | 0 | 0.3 s |
| 11 | Currency matrix | `npx tsx scripts/audit/currency-matrix.ts` | **25 / 0** (writes 360-row CSV) | 0 | 0.2 s |
| 12 | Accounting integrity | `npx tsx scripts/audit/accounting-integrity.ts` | **31 / 0** | 0 | 0.2 s |
| 13 | Auto-withdrawal race model | `npx tsx scripts/audit/auto-withdrawal-race.ts` | **20 / 0** | 0 | 0.3 s |

**Total audit/unit assertions executed and passing: 1,194 + 64 + 80 + 171 + 108 + 45 + 25 + 31 + 20 + 18 = 1,756.**

## 2. Per-file unit counts (`npm test`)

| File | Assertions |
|---|---|
| `isolation-test.mjs` | 60 |
| `env-test.ts` | 20 |
| `resilience-test.ts` | 20 |
| `admin-test.ts` | 20 |
| `captcha-test.ts` | 18 |
| `checkout-test.ts` | 61 |
| `pricing-test.ts` | 30 |
| `features-test.ts` | 38 |
| `security-test.ts` | 46 |
| `auth-test.ts` | 69 |
| `observability-test.ts` | 121 |
| `migration-test.ts` | 39 |
| `contract-test.ts` | 76 |
| `seo-test.ts` | 164 |
| `sweep-test.ts` | 54 |
| `tolerance-test.ts` | 11 |
| `autopayout-test.ts` | 18 |
| `fee-engine-test.ts` | 80 |
| `payouts-test.ts` | 171 |
| `swap-router-test.ts` | 78 |
| **Total** | **1,194** |

## 3. Build evidence

- `npm run build`: `✓ Compiled successfully`, `✓ Generating static pages (78/78)`, middleware 305 kB. Prisma client generated.
- `npm run cf:build`: `Worker saved in .open-next\worker.js 🚀`, `OpenNext build complete.` (Windows warning is non-fatal; CI runs on Ubuntu.)
- `npx hardhat test`: `Compiled 23 Solidity files successfully`, `18 passing (1s)`.

## 4. Flakiness note (resolved)

The first `mass-payouts-http` run failed intermittently with `TypeError: fetch failed → bad port`. Root cause: this host's ephemeral port range is **1024–15000** (`netsh int ipv4 show dynamicport tcp`), which includes ports undici refuses to `fetch` (6000, 6665–6669, 10080, …). The harness now re-binds until it gets a non-blocked port (`listenPublic`) and closes with `closeAllConnections()`. Re-run: **108 / 0**, deterministic.

## 5. Suites that could NOT be run (`NOT RUN`)

| Suite | Status | Blocker |
|---|---|---|
| Browser / Playwright E2E | **NOT RUN** | No browser harness/binary available in this environment |
| Live Postgres integration (`postgres-integration.mjs`) | **NOT RUN** | No isolated Postgres instance |
| Live rate-limit Postgres E2E | **NOT RUN** | No isolated Postgres instance |
| `webhook-test.ts` (needs DB) / `watcher-test` (needs chains) | **NOT RUN** | Require DB / live RPC |
| Real ChangeNOW / 1inch calls | **NOT RUN** | Provider keys not present (and must not be used here) |
| Real EVM/Tron signer + broadcast | **NOT RUN** | No funded testnet key |
| Sentry source-map upload | **NOT RUN** | Needs `SENTRY_AUTH_TOKEN` (+ org/project/release) |

These are **not failures**; they are environmental blockers recorded per the "no fabricated results" rule.

## 6. Artifacts (logs saved alongside the repo)

`typecheck-audit.log`, `audit-fee-policy.log`, `audit-fee-engine-baseline.log`, `audit-payouts-baseline.log`, `audit-mass-payouts.log`, `audit-changenow.log`, `audit-currency.log`, `audit-accounting.log`, `audit-withdrawal-race.log`, `audit-npm-test.log`, `audit-build.log`, `audit-cf-build.log`, `audit-contracts-install.log`, `audit-contracts-test.log` (in the project root, `C:\Users\LENOVO\Documents\Default Project\`).

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**