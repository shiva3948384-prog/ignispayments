# Worker Coverage Report

Scope: every background/scheduled execution path in the repo, what runs where, what the tests cover, and what is **not** covered.

---

## 1. There are two "worker" concepts

| Name | File | Runtime | Role |
|---|---|---|---|
| **Cloudflare Worker** (edge) | `worker.ts` | workerd (Cloudflare) | HTTP entry (`fetch`) + `scheduled` cron handler |
| **Watcher worker** (Node) | `scripts/watcher.ts` → `src/lib/watcher/scheduler.ts` | Node long-lived process | Polls chains for deposits; sweeps |
| **Payout worker** (proposed) | `src/lib/payouts/payout.worker.ts` | BullMQ/Redis (proposed) | Executes mass-payout items |

## 2. The edge cron (`worker.ts` `scheduled`) — what it actually does

`wrangler.jsonc:33` schedules `*/5 * * * *` (**every 5 minutes**). The `scheduled` handler (`worker.ts:288-370`) runs, in order:

| Step | Call | Effect | Line |
|---|---|---|---|
| 1 | `restPing()` + `recordCronRun()` | heartbeat / reachability | `:292-293` |
| 2 | `processDueDeliveries(10, 3)` | retry merchant webhooks | `:307` |
| 3 | `runConsolidationTick(2)` | **consolidate confirmed USDT-BEP20 deposits** to operator address | `:321` |
| 4 | `runSwapTick(1)` | **convert** finished non-settlement deposits → USDT-BEP20 | `:334` |
| 5 | `runPayoutTick(2)` | **auto-withdraw merchant balances** (if `AUTO_PAYOUT_ENABLED=true`) | `:347` |
| 6 | `forwardOperatorProfit()` | **send operator surplus to admin** | `:361` |

All six are wrapped in individual `try/catch` so one failure does not stop the others.

### F-18 — the header comment is wrong and dangerous

`worker.ts:8-12` says:

> "the on-chain watcher/sweep does NOT run here … this cron handler is only a lightweight heartbeat that proves the trigger fires and can reach Supabase"

That is **false** for the current code: the cron **moves money** (consolidation, swap, auto-payout, profit forward). A reviewer trusting the header would believe the cron is inert. The header must be corrected, and the money-moving steps must be explicitly gated. **Severity: High** (documentation/operational safety).

### Concurrency implication

Within one cron invocation the steps are awaited sequentially, so they do not race **each other**. But a user-triggered `payWithdrawalNow` (HTTP) can run **concurrently** with the cron's `runPayoutTick` / `forwardOperatorProfit`, which is exactly the F-06…F-08 race (`AUTO_WITHDRAWAL_REVIEW.md`). A cron **retry** after a timeout has the same effect.

## 3. The Node watcher (`src/lib/watcher/*`)

| File | Role |
|---|---|
| `scheduler.ts` | one tick per process; `globalThis` guard; skips a tick if the previous is still running; interval default 30 s |
| `tick.ts` | scans due payments, `evaluate`s them, confirms sweeps, optionally sweeps |
| `evaluate.ts` | status machine: `waiting → confirming → finished`, plus `partially_paid`/`overpaid`/`underpaid`/`expired`; tolerance support |
| chain adapters | `evm.ts`, `bitcoin.ts`, `bch.ts`, `doge.ts`, `tron.ts`, `solana.ts`, `ton.ts` |
| `check.ts` | one payment check (RPC) with a "no funds → skip tip" fast path |

Startup: `scripts/watcher.ts` sets `WATCHER_ENABLED=true` unless explicitly off, then `startWatcher({ keepAlive: true, runImmediately: true, force: true })`.

> **Note:** the edge worker does **not** run this watcher. Deposits are detected by the Node watcher (or GitHub Actions), while the edge cron does consolidation/swap/payout. This split is intentional per the header, but the header's "only a heartbeat" claim is still wrong (F-18).

## 4. Test coverage map

| Component | Tests | Coverage |
|---|---|---|
| `evaluatePayment` status matrix | `features-test` (38) | waiting/confirming/finished/partial/overpaid/underpaid/expired, tolerance |
| `checkDue` scheduling | `checkout-test` (subset of 61) | poll throttle, manual floor, terminal states never re-scanned |
| Sweep signing (BTC/DOGE/BCH/SOL/TON/EVM/TRON) | `sweep-test` (54) | BIP143, EIP-155, ATA derivation, TON BOC, deterministic wire bytes |
| Consolidation decision | `autopayout-test` (18) | worth-it vs below-min vs buffer |
| Auto-payout split | `autopayout-test` (18) | 5% fee / net math (live legacy values) |
| Payout worker (proposed) | `payouts-test` (171) | claim, confirming, retry, permanent failure, batch finalise |
| Webhook delivery/retry | `payouts-test` (subset) | retry on 500/429/408, no retry on 400/404/200, backoff, max attempts |
| Edge guard (rate limit, traps, UA) | `security-test` (46) + `observability-test` (121) | clientIp precedence, traps, strike escalation, shared limiter |
| Cron money steps | **NOT UNIT-TESTED** | `runPayoutTick`/`forwardOperatorProfit`/`runSwapTick`/`runConsolidationTick` are only modelled by `auto-withdrawal-race` (20) at the logic level |

## 5. Gaps

| ID | Gap | Impact |
|---|---|---|
| W-1 | The edge cron's money steps have **no integration test** (they need a DB + RPC + funded wallet). | Only the reference race model covers them. |
| W-2 | `worker.ts` is `@ts-nocheck` (needed to bridge OpenNext output), so type errors in the glue are not caught by `tsc`. | Glue must be reviewed by eye. |
| W-3 | The payout worker is **proposed**; the live auto-payout does **not** use claim-first. | F-06/F-07/F-08 remain. |
| W-4 | No dead-letter / alert when a cron money step fails repeatedly. | Silent failure possible. |
| W-5 | Cron overlap with an HTTP withdrawal is unguarded. | Double-pay risk. |

## 6. Verdict

The **detection** path (watcher/evaluate/sweep) is well covered by deterministic tests. The **edge cron money path** is not, and its header mislabels it as inert. Both must be corrected and independently reviewed before live payout is considered safe.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**