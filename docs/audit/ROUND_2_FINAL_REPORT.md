# Round 2 — Final Report (Critical Remediation)

Branch: `audit/round-2-critical-remediation` (based on merged Round 1 master
`9d9acd87`). Mode: **isolated development & simulation only**. No live money
path was enabled, no funds moved, no contract deployed.

---

## Part 1 — Executive summary

Round 2 verified every material Round 1 claim, reproduced the critical
money-moving defects (F-06…F-10, F-16, F-18…F-20), and shipped isolated fixes
plus regression coverage where the fix does not touch live money. The live
financial gates remain **blocked**. Round 1's defect claims are all confirmed;
no Round 1 claim was found to be overstated.

## Part 2 — Scope and method

Hermetic harnesses (`scripts/audit/*`, `scripts/run-audit.mjs`), no network
(loopback only for the payout HTTP test), no DB, no provider key, no funds.
Evidence: `npm run typecheck` (exit 0), `npm test` (20 files / 1,196 assertions),
`npm run test:audit` (8 suites / 449 assertions), Hardhat (18 passing). DB and
browser suites are **NOT RUN** (no Postgres/Redis/Playwright).

## Part 3 — Verification of Round 1 claims

All confirmed against current code: live 5% commission (`settlement.ts:25`), 0%
email allowlist (`:32`), 0.50% swap (`:41`), `FIXED_GAS_USD=0.01`
(`pricing.ts:97`), `SWAP_ENABLED`/`AUTO_PAYOUT_ENABLED=true` (`wrangler.jsonc`),
F-06…F-10, F-16, F-18…F-20. Details: `ROUND_2_VERIFICATION.md`.

## Part 4 — F-06 duplicate withdrawal

Reproduced: two concurrent `payWithdrawalNow` both broadcast (read → broadcast →
update, no claim); a DB failure after broadcast re-pays on the next tick.
Reference claim-first fix shows exactly one broadcast/paid.
`ROUND_2_CONCURRENCY_RACES.md`, `auto-withdrawal-race.ts` (31/31).

## Part 5 — F-07 duplicate auto-payout

Reproduced: `runPayoutTick` `findFirst → create` with no unique constraint. Three
concurrent ticks pay each merchant at most once under claim-first. Required live
fix: unique partial index on `Withdrawal(merchantId)` for in-flight statuses +
claim-first. `ROUND_2_DATABASE_INTEGRITY.md`.

## Part 6 — F-08 operator surplus

Reproduced: `forwardOperatorProfit` reads hot-wallet vs liability unlocked; two
ticks forward the same surplus, pushing merchant float below liability. The
reservation model proves `spendable + reserved = merchant payable`.

## Part 7 — F-09 refund concurrency

Reproduced: `createRefund` (`remaining → outstanding → available → create`) has
an `await` gap; two concurrent full refunds produce 200% refund. Fix shape:
serialise read+insert (`SELECT … FOR UPDATE` / conditional insert).
`refund-race.ts` (19/19).

## Part 8 — F-10 / journal absence

`accounting-integrity.ts` (50/50) extends the reference model with pending→
confirmed deposits and the payout reservation lifecycle, and re-proves
Σ balances = 0, every entry balanced, revenue bookable exactly once. The live
system is still derived (no journal) — XR-01 open. Proposed `JournalEntry` schema
recorded, **not applied**.

## Part 9 — Fee policy validation

Exact rupee boundaries (₹0 / 1,00,000 / 4,99,999 / 5,00,000 / 5,00,001 /
6,00,000 / 10,00,000) pass; monthly reset is **UTC** (documented, incl. the IST
consequence); 20 interleaved pay-ins match sequential; rounding is always up;
a swap is charged 0.30% **once** (not 0.60%); legacy 5%/0.5%/$0.01/email are
excluded. `fee-policy-validation.ts` (81/81).

## Part 10 — F-16 payout ₹10 fix

**Fixed.** ₹10 per recipient is the single source of truth, FX-converted at
quote time with round-up (₹80→13¢, ₹90→12¢). Applied in `payouts/fees.ts` and
`fee/feeEngine.ts`; `$0.12` is no longer authoritative. Regression coverage in
`fee-engine-test.ts` and `payouts-test.ts`.

## Part 11 — Currency capability matrix

**360 distinct symbols / 812 (symbol, network) rows** (Round 1: 65). Asserted
`uniqueSymbols ≥ 350`; combination count reported separately. Seven capabilities
per row; provenance/verification/min-max/memo/maintenance tracked; synthetic rows
capability-false; only `USDT.BEP20` treated live. Output:
`ROUND_2_CURRENCY_CAPABILITY_MATRIX.csv`. Never claimed as 350+ live.
`ROUND_2_CURRENCY_MATRIX.md`.

## Part 12 — ChangeNOW full lifecycle

Two offline harnesses (45/45, 44/44): discovery, pairs, min/max, standard vs
fixed quote, expiry, create, waiting/deposit, confirming→exchanging→sending,
finished, failed/expired/refunded/uncertain(lost)/duplicate/delayed/maintenance/
schema-drift, and local reconciliation. Same symbol on two networks
(USDT BEP20 vs TRC20) is two assets, never a direct transfer.
`ROUND_2_CHANGENOW_LIFECYCLE.md`.

## Part 13 — Mass payouts: fail-safe, partial enqueue, uncertainty

F-19 fixed: `SafetyMode` defaults to `strict`; missing atomic ports throw before
money moves. Sizes 1/10/50/100/250/500 accepted; 501/1000 rejected
`TOO_MANY_RECIPIENTS` with nothing enqueued. Partial-enqueue + `queue.remove`
failure reports every orphan, releases the reservation, rejects the batch, and
the worker no-ops orphans. Lost provider response → `uncertain` (parked, not
retried, blocks finalisation). `mass-payouts-http.ts` (135/135).

## Part 14 — Database / persistence integrity

Live gaps: no unique partial index (F-07), no refund lock (F-09), no journal
(F-10). Proposals recorded, **not applied**. Disposable Postgres/Redis
unavailable → those suites **NOT RUN**. `ROUND_2_DATABASE_INTEGRITY.md`.

## Part 15 — Worker F-18 / F-20

F-18: the misleading "only a heartbeat" header is corrected — the cron actually
consolidates/swaps/pays/forwards money. F-20: the file-wide `@ts-nocheck` is
removed; `worker.ts` is back under `tsc` with narrow local types; typecheck exit
0. `ROUND_2_WORKER_COVERAGE.md`.

## Part 16 — Security review

Webhook HMAC-SHA256 signature is constant-time and correct, but has **no replay
freshness** (needs a signed timestamp window) and at-least-once ordering.
Contracts: 18 passing but **UNAUDITED**, not deployed. Frontend copy must match
the selected policy. Tax is **TAX_POLICY_UNVERIFIED**. `ROUND_2_SECURITY_REVIEW.md`.

## Part 17 — Test execution

`npm run test:audit` → 8 suites / **449** / 0 failed (exit 0, ≈2.5 s).
`npm test` → 20 files / **1,196** / 0 failed (exit 0). `npm run typecheck` → exit
0. `contracts/proposed` → **18 passing**. NOT RUN: Postgres, Redis, webhook E2E,
watcher/chain, browser E2E. Logs in `docs/audit/logs/`.
`ROUND_2_TEST_EXECUTION.md`.

## Part 18 — Finding status

| ID | Severity | Status |
|---|---|---|
| F-06 | Critical | reproduced; model+test; **live gate open** |
| F-07 | Critical | reproduced; model+test+schema proposal; **live gate open** |
| F-08 | Critical | reproduced; model; **live gate open** |
| F-09 | High | reproduced; model+test; **live gate open** |
| F-10 | High | reproduced; model extended; **journal not shipped** |
| F-16 | Medium | **fixed** (₹10 source of truth) |
| F-18 | High | **fixed** (comment corrected) |
| F-19 | Medium | **fixed** (strict default) |
| F-20 | Medium | **fixed** (typechecked) |
| LIVE-1…6 | Critical | **open** (5%, email, 0.5%, $0.01, flags) |

## Part 19 — Residual risks and release gates

1. Live payout/refund races (F-06…F-09) unresolved → **payout/refund off**.
2. No journal (XR-01) → period close cannot be certified.
3. Legacy live fee values + `SWAP_ENABLED`/`AUTO_PAYOUT_ENABLED=true` must be
   turned off/removed before activation.
4. Webhook replay freshness missing.
5. Contracts unaudited. Tax unverified. Exposed `ghp_…` token not yet rotated.
6. DB/E2E suites NOT RUN against disposable infra.

## Part 20 — Recommended operator actions

1. Rotate/revoke the exposed GitHub token; supply `SENTRY_AUTH_TOKEN`.
2. Provide disposable Postgres + Redis; run the NOT-RUN suites; record results.
3. Approve (or reject) the ₹699 Pro price and the UTC period boundary.
4. Commission the append-only journal + unique partial index + claim-first
   rewrite **as one reviewed change**; keep gates off until sign-off.
5. Independent specialist security + smart-contract audit before any deploy.
6. Publish pricing/legal copy strictly from the selected policy.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
