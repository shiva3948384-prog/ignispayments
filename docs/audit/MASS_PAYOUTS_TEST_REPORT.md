# Mass Payouts Test Report

**Harness:** `scripts/audit/mass-payouts-http.ts`
**Command:** `npx tsx scripts/audit/mass-payouts-http.ts`
**Result:** **108 passed, 0 failed** (exit 0, 0.8 s)
**Transport:** real `node:http` server on `127.0.0.1` + `fetch`. The only network traffic is loopback between the script and its own server.
**Isolation:** in-memory `BatchStore`, idempotency store, balance, queue, price/gas/swap oracles. No DB, no Redis, no provider key, no funds.

Companion unit suite: `scripts/payouts-test.ts` → **171 passed, 0 failed** (estimate math, service, controller, nonce manager, executors, router, worker, webhook).

---

## 1. auth + estimate (20)

- Missing key → `401 UNAUTHORIZED`; unknown key → `401`.
- Valid estimate → `200`, `valid`, **principal is a string** (bigint-safe).
- **Flat fee ₹10 → 12 cents** (this is the hardcoded-constant path; see F-16).
- Gas itemised; `total = principal + flat + gas`; 5 line items; lines sum to total.
- Unknown network → `200` with `valid=false`, error surfaced.
- `(id, network)` mismatch rejected; bad address rejected.
- **`USDT.TRC20` vs `USDT.BEP20` is `CROSS_CHAIN`.**
- **Gas oracle down → invalid** (no zero under-quote); gas error surfaced.

## 2. idempotency + balance (34)

- Missing key → `400`; short key → `400`.
- First create → `201`, status `pending`, 2 items, item `queued`, **not** a replay, 2 jobs enqueued, balance reserved.
- Replay → `200`, `replayed=true`, **same** batch, **zero** extra jobs, one batch in store.
- Same key + different body → `409 IDEMPOTENCY_CONFLICT`.
- Other merchant → `404 BATCH_NOT_FOUND`; owner → `200`; unknown → `404`.
- Insufficient balance → `402`, nothing enqueued, nothing reserved.
- **Concurrency (different keys, one batch's balance): `201,402`**, one batch persisted, loser `INSUFFICIENT_BALANCE`.
- **Same key concurrently: one `201`, one `409 IDEMPOTENCY_IN_PROGRESS`**, one batch, one job per recipient.

## 3. partial enqueue (7)

`failAtIndex = 3` on a 10-recipient batch:

- Response `503 ENQUEUE_PARTIAL`.
- Detail reports `enqueued=3` of `10`.
- Compensation removed exactly 3 jobs; **queue is empty** (nothing live).
- Balance reservation **released**.
- Batch marked **`rejected`**.

## 4. recipient limits (32)

| Size | Result | Items | Jobs | Flat | Reservation |
|---|---|---|---|---|---|
| 1 | 201 | 1 | 1 | 12×n | 117×n |
| 10 | 201 | 10 | 10 | 12×n | 117×n |
| 50 | 201 | 50 | 50 | 12×n | 117×n |
| 100 | 201 | 100 | 100 | 12×n | 117×n |
| 500 | 201 | 500 | 500 | 12×n | 117×n |
| 501 | **422** | — | 0 | — | — |
| 1000 | **422** | — | 0 | — | — |

`501/1000 → TOO_MANY_RECIPIENTS`, nothing enqueued. (`117 = 105 principal + 12 flat` per recipient at the harness fixture.)

## 5. fingerprint (4)

- SHA-256 fingerprint is **64 hex chars (256-bit)**.
- The **old 32-bit FNV-1a collides** on two *different* variable-length payloads in ≤ 300k samples (reproduced).
- The two colliding payloads are genuinely different.
- **SHA-256 does not collide** on the same pair.

> Note on methodology: a fixed-length hex suffix is **injective** under FNV-1a, which is exactly why the original test looked green on sequential data. The corrected test draws **variable-length** addresses and finds a real collision. This is a test *strengthening*, not a weakening.

## 6. worker races (5)

- Executor called **exactly once** for one item.
- Item `confirming`; attempts incremented once; batch `processing`.
- A duplicate delivery **after broadcast is a no-op** (claim-first blocks the second worker).

## 7. confirmation + lost response (7)

- `confirm` → `completed`; item completed; batch completed.
- A transient error is **re-thrown for the queue**, item back to `queued`, **no tx hash persisted**.
- **Lost-response double-send risk is real and documented**: if a provider accepts a payout but the reply is lost, the retry can double-send unless provider status is polled by `providerRef` first (L-5).

## 8. What is NOT tested (and why)

| Scenario | Status | Blocker |
|---|---|---|
| Real Postgres conditional UPDATE / unique index | **NOT RUN** | Needs an isolated Postgres (operator) |
| Real Redis/BullMQ queue semantics | **NOT RUN** | Needs Redis (operator) |
| Real EVM signer + nonce under chain reorg | **NOT RUN** | Needs funded testnet key |
| Real ChangeNOW Payout API (lost response) | **NOT RUN** | Needs provider key |
| End-to-end with a browser | **NOT RUN** | Browser/E2E suite unavailable here |

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**