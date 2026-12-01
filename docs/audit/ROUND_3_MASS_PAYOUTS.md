# Round 3 — Mass payouts (F-19 / NEW-01)

## Sizes

`src/lib/payouts/fees.ts` exports `MAX_PAYOUT_RECIPIENTS = 500`. The database
enforces `recipient_count BETWEEN 1 AND 500`.

| Size | Result |
|---|---|
| 1 | accepted |
| 10 | accepted |
| 50 | accepted |
| 100 | accepted |
| 250 | accepted |
| 500 | accepted |
| 501 | rejected (`23514`) |
| 1000 | rejected (`23514`) |

A batch of 500 persists exactly **500** recipient rows and a fee snapshot that
round-trips as JSON. For the harness fixture (principal 500 + flat 6,500 + gas
500) the snapshot total debit is **7,500** minor units.

## Persistence and fee snapshot

`audit_payout_batch` stores:

* `request_fingerprint` and `idempotency_key` (unique);
* `principal_minor`, `fee_flat_minor`, `fee_gas_minor`, `fee_swap_minor`,
  `fee_liquidity_minor`, `total_debit_minor`;
* `fee_snapshot` JSONB with the per-line USD cents and the FX micro-rate.

The total debit is stored at quote time, so a later FX move cannot silently
change what the merchant was quoted.

## Item integrity

* `(batch_id, idx)` is unique → duplicate fan-out is rejected (`23505`).
* `amount_minor > 0` → zero/negative recipient amounts are rejected (`23514`).
* Merchant ownership is enforced by predicate; a foreign merchant cannot read
  another merchant's batch.

## NEW-01 — partial enqueue compensation

Simulated failure at job 6 of 10:

* 6 jobs are enqueued before the failure;
* compensation releases the reservation **exactly once** and marks the batch
  `rejected`;
* `queue.remove` is counted (5 of 6), leaving 1 orphan job;
* the orphan is claimed by a worker and becomes a **no-op** because the batch is
  rejected;
* a second compensation is idempotent and releases no extra funds;
* the merchant balance and reserved balance return exactly to their prior
  values.

## F-19 — atomic ports / rollback

When the reservation release itself fails (`JOURNAL_UNAVAILABLE`):

* the batch status rolls back to `pending`;
* the merchant balance is untouched;
* re-enqueue inserts no duplicate jobs;
* a live job lease blocks a second worker; an expired lease is reclaimable.

## Evidence

`docs/audit/evidence/round3/postgres-round3.log` — 152 assertions, including
9 batches / 926 items and the queue-compensation section.