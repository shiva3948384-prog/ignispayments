# Round 3 — Worker coverage

## What was exercised

| Worker path | Coverage | Where |
|---|---|---|
| Watcher / deposit detection | hermetic suite | `scripts/watch…` via `npm test` (`sweep-test.ts`, `checkout-test.ts`) |
| Sweep / settlement | hermetic suite | `scripts/sweep-test.ts` |
| Auto-payout scheduler | check-then-create race, idempotency | `scripts/autopayout-test.ts`; PG harness F-07 |
| Payout batch worker | lease, claim, expiry, orphan no-op | PG harness (`claimPayoutJob`) |
| Refund worker | reserve / paid / failed / duplicate | PG harness F-09; `refund-race.ts` |
| Provider operations | lost response → `uncertain`, no retry, reconcile once | PG harness |
| Webhook ingest | signature, freshness, dedupe, redaction | `webhook-replay.ts`; PG harness |

## Job-queue semantics proven on PostgreSQL

* A fresh job is claimable; a live lease blocks a second worker; an expired
  lease is reclaimable.
* A job whose batch is `rejected` is a **no-op** (marked `orphan`, no funds
  move).
* Re-enqueue never duplicates `(batch_id, item_idx)` jobs.
* Partial enqueue is compensated exactly once.

## What was NOT run

* No live worker process was started against a provider or chain.
* No BullMQ/Redis queue was used: the repository deliberately has no Redis
  dependency (`payout.worker.ts` is in-memory by design).
* Browser-driven worker flows were not executed (see
  `ROUND_3_TEST_EXECUTION.md`).

## Reproduce

```
npm test
npm run test:audit
npm run test:postgres:round3
```