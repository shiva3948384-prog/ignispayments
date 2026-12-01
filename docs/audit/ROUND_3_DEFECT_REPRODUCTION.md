# Round 3 — Defect reproduction and regression evidence

All defects below were reproduced on the isolated reference implementation and
regression-tested. **None of them is fixed by enabling live money movement.**
The live entry points remain blocked; the fixes are models, guards and tests.

| ID | Defect | Round 3 regression evidence | Result |
|---|---|---|---|
| **F-06** | Duplicate/concurrent withdrawal claims | `postgres-round3.ts` — 2-way and 10-way claim races, stale-lease reclaim, uncertain response not re-claimed/re-settled | one winner; uncertainty parked; exactly one payout entry after reconciliation |
| **F-07** | Auto-payout check-then-create | 2 concurrent schedulers on one idempotency key; 10 concurrent debits on a 5× balance; cross-merchant isolation | one allocation; exactly 5 of 10 debits succeed; balance never negative |
| **F-08** | `forwardOperatorProfit` unlocked surplus | new `audit_operator_float` compare-and-set guard: 2 concurrent forwards; 10 forwards on a 2.5× surplus | surplus deducted once; exactly 2 of 10 succeed; never negative |
| **F-09** | Refund over-allocation | 2 concurrent full refunds; partial + remainder + over-principal + duplicate key; insufficient balance | one full refund succeeds; refunded never exceeds captured |
| **F-10** | No double-entry journal | 14-account chart, immutable journal, deferred balance trigger, trial balance, per-merchant reconciliation | trial balance balances; all 7 merchants reconcile exactly |
| **F-16** | Two flat-fee definitions / `$0.12` fallback | `pricing-consistency.ts` — missing/zero/negative FX, unauthorised override, source scan | quote invalid without FX; override rejected without opt-in; no arithmetic 12¢ |
| **F-19** | Optional atomic ports | batch creation, item fan-out, fee snapshot, transaction rollback on release failure | 9 batches / 926 items; failed release rolls status and balance back |
| **NEW-01** | Partial mass-payout enqueue leaves funds reserved | inject failure at job 6 of 10; compensate; duplicate compensate; orphan job claim | reservation released exactly once; orphan is a no-op |
| **NEW-02** | Webhook replay | timestamp-bound HMAC SHA-512, ±300 s window, `(merchant,event_id)` uniqueness | first accepted, replay rejected, stale/future rejected, per-merchant isolation |

## F-06 — duplicate withdrawal

* Creating the same idempotency key twice returns the original withdrawal and
  leaves exactly one row.
* 2 concurrent claims → 1 winner. 10 concurrent claims → 1 winner.
* A stale `processing` lease is reclaimable after a worker crash.
* A lost provider response parks the withdrawal as `uncertain`; it cannot be
  re-claimed or re-settled as paid. Manual reconciliation posts exactly one
  `WITHDRAWAL_PAID` entry and decrements reserved exactly once.
* `confirming` is not `paid`; a later confirmation can complete it.
* A failed withdrawal returns funds to available and posts one reversal.
* A duplicate tx hash is rejected by the unique index (`23505`).

## F-07 — automatic payout

* Two schedulers with the same `(merchant, day)` key: exactly one allocation,
  the loser sees `DUPLICATE_RUN`, and there is no over-deduction.
* 10 concurrent debits of 100 against a 500 balance: exactly 5 succeed and the
  balance ends at 0 (never negative).
* Independent merchants do not interfere (m6/m7 both end at 97,000).
* Duplicate run ids are rejected (`23505`).

## F-08 — operator-profit forwarding

* Two concurrent forwards of 50,000 against 100,000: one succeeds, the other is
  a duplicate, surplus ends at 50,000, one forward row.
* 10 concurrent forwards of 20,000 against 50,000: exactly 2 succeed, surplus
  ends at 10,000, three forward rows in total.
* A forward larger than the surplus is rejected with `INSUFFICIENT_PROFIT`.

## F-09 — refunds

* Two concurrent full refunds: one succeeds, the loser is
  `EXCEEDS_REFUNDABLE`, refunded never exceeds captured.
* Partial 400 + remainder 600 both succeed; a further 1 is rejected.
* Duplicate idempotency key → `DUPLICATE_REFUND`.
* Duplicate settlement notification is a no-op and posts no extra entry.
* A refund that exceeds the merchant's spendable balance is rejected with
  `INSUFFICIENT_BALANCE` (and the refundable counter rolls back).

## F-10 — accounting

Covered in `ROUND_3_ACCOUNTING_INTEGRITY.md` and
`ROUND_3_DATABASE_INTEGRITY.md`: 14 accounts, 45 journal entries, 88 lines,
deferred balance enforcement, immutability triggers, trial balance, and exact
per-merchant reconciliation.

## F-16 / F-19 / NEW-01 / NEW-02

Covered by `pricing-consistency.ts`, `ROUND_3_MASS_PAYOUTS.md` and
`ROUND_3_SECURITY_REVIEW.md` respectively.

## Live status

Every defect above remains **LIVE-BLOCKED**. The reference implementation and
regression suites do not enable production execution and do not move funds.