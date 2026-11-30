# Round 2 — Database & Persistence Integrity

Status: **model + proposals only.** No schema was applied to any production
database. Disposable-DB validation was **NOT RUN** (no Postgres/Redis available —
see §4).

---

## 1. What the live schema is missing

| # | Gap | Consequence | Finding |
|---|---|---|---|
| D-1 | No unique partial index on `Withdrawal(merchantId)` for `status in (pending, processing)` | `runPayoutTick` can create two payouts for one balance | F-07 |
| D-2 | No `SELECT … FOR UPDATE` / conditional insert around the refund reservation | two concurrent refunds over-reserve | F-09 |
| D-3 | No `JournalEntry` / `LedgerEntry` model (derived balances only) | no period close, no tamper-evidence | F-10 / XR-01 |
| D-4 | No idempotency key on payout batches enforced at the DB level | replay safety relies on application state | F-19 (proposed) |

## 2. Proposed unique partial index (F-07) — NOT applied

```sql
CREATE UNIQUE INDEX IF NOT EXISTS withdrawal_one_per_merchant_inflight
  ON "Withdrawal" ("merchantId")
  WHERE "status" IN ('pending', 'processing');
```

This makes the check-then-create race impossible at the storage layer: the second
insert fails, and the caller falls through to reconciliation. **Not applied to
production** — this is a proposal for review alongside the claim-first rewrite.

## 3. Proposed refund serialisation (F-09) — NOT applied

```sql
BEGIN;
-- Lock the payment row so the availability read cannot interleave.
SELECT * FROM "Payment" WHERE "id" = $1 FOR UPDATE;
-- Recompute remaining/reserved/available inside the lock.
INSERT INTO "Refund" (...) VALUES (...) RETURNING *;
COMMIT;
```

The transaction alone does **not** fix a broadcast-then-write problem (an on-chain
send cannot be rolled back), but combined with the unique index it fixes the
check-then-create races. The correct pattern remains **claim-first + unique index
+ idempotent reconciliation**, not a naive transaction around a broadcast.

## 4. Disposable-DB / queue validation — NOT RUN

| Check | Environment probe | Result |
|---|---|---|
| `psql` client | not found | — |
| `redis-cli` client | not found | — |
| Postgres `127.0.0.1:5432` | closed | — |
| Redis `127.0.0.1:6379` | closed | — |

`npm run postgres-test` and the rate-limit DB suites require a live database and
were therefore **NOT RUN**, not PASS. They are listed as NOT RUN in
`ROUND_2_TEST_EXECUTION.md`. **No production DB was contacted.**

If a disposable Postgres/Redis is provided, the intended commands are:

```
npm run postgres-test
npm run ratelimit-pg-test
```

and the proposed journal/index migrations should be applied **only to the
disposable instance**, then the identities in
`ROUND_2_ACCOUNTING_INTEGRITY.md` re-run against real rows.

## 5. Idempotency at the boundary

The HTTP harness proves the **application-level** idempotency contract
(`POST /v1/payouts/batch`): missing key rejected, short key rejected, replay
returns the same batch, a different body with the same key is a `409`, and
cross-merchant reads are `404`. The **durable** store still needs a DB-enforced
unique constraint on the idempotency key before activation.

## 6. Operator action items

1. Provide a disposable Postgres + Redis, then run the DB suites and record the
   result (currently NOT RUN).
2. Review and, if approved, ship D-1 (unique partial index) **with** the
   claim-first rewrite — never the index alone.
3. Commission the append-only journal (D-3) with finance; it closes XR-01.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
