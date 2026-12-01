# Round 3 — Concurrency races on persistent PostgreSQL

Executed by `scripts/audit/postgres-round3.ts` against a disposable embedded
PostgreSQL cluster on `127.0.0.1:55434`. Each race opens independent
connections, so the guarantees come from the database, not from a single Node
event loop.

## Results

| Race | Load | Expected | Observed |
|---|---|---|---|
| Withdrawal claim (F-06) | 2 concurrent claims | exactly 1 winner | 1 |
| Withdrawal claim (F-06) | 10 concurrent claims | exactly 1 winner | 1 |
| Withdrawal after uncertainty | re-claim + re-settle | both refused | refused |
| Auto-payout (F-07) | 2 schedulers, same key | 1 allocation, 1 `DUPLICATE_RUN` | 1 / 1 |
| Auto-payout (F-07) | 10 debits of 100 on 500 | 5 succeed, balance 0 | 5 / 0 |
| Auto-payout isolation (F-07) | 3 allocations each for m6/m7 | 97,000 each | 97,000 / 97,000 |
| Operator profit (F-08) | 2 forwards of 50,000 on 100,000 | 1 success, 1 duplicate | 1 / 1 |
| Operator profit (F-08) | 10 forwards of 20,000 on 50,000 | 2 succeed, surplus 10,000 | 2 / 10,000 |
| Refund (F-09) | 2 full refunds | 1 success, 1 over-refund | 1 / 1 |
| Refund (F-09) | partial + remainder + excess | 400 + 600 ok, 1 rejected | as expected |
| Mass-payout item fan-out | 500 recipients | 500 unique items | 500 |
| Mass-payout queue (NEW-01) | fail at job 6 of 10 | 6 jobs, 1 orphan, release once | 6 / 1 / once |
| Webhook replay (NEW-02) | same `(merchant,event_id)` twice | 1 accepted, 1 rejected | 1 / 1 |
| Webhook isolation (NEW-02) | same event id, two merchants | 2 rows | 2 |

## How the guarantees are enforced

* **Withdrawal claim** — conditional `UPDATE ... WHERE status IN ('pending',
  'processing') AND (lease_until IS NULL OR lease_until < now()) RETURNING id`.
* **Auto-payout** — unique `(idempotency_key)` plus a conditional balance debit
  in the same transaction; the loser rolls back.
* **Operator surplus** — compare-and-set `UPDATE ... WHERE profit_minor >= $1`
  before inserting the forward row.
* **Refunds** — `UPDATE audit_refundable ... WHERE refunded_minor + $2 <=
  captured_minor` is the serialisation point; the balance debit fails closed.
* **Queue compensation** — release is keyed by the batch id, so a second
  compensation is a no-op; an orphan job on a rejected batch is a no-op.
* **Webhooks** — `UNIQUE (merchant_id, event_id)` is the dedupe point.

## Reconciliation invariant

After every race, the harness runs a trial balance and a per-merchant
reconciliation. All 7 seeded merchants satisfy:

```
audit_balance.available_minor = Σ LIAB_MERCHANT_AVAILABLE (credit − debit)
audit_balance.reserved_minor  = Σ (LIAB_MERCHANT_RESERVED + LIAB_WITHDRAWAL + LIAB_REFUND) (credit − debit)
```

No uncertain item is counted as settled.

## Evidence

* `docs/audit/evidence/round3/postgres-round3.log`
* `docs/audit/evidence/round3/round3-postgres-evidence.json`