# Round 3 — Database integrity (persistent PostgreSQL)

Round 3 introduces a real, disposable PostgreSQL schema to prove the financial
invariants persist. It is **not** a Prisma migration and is never applied to
production.

## How the database is created

`scripts/audit/postgres-round3.ts`:

1. starts an embedded PostgreSQL cluster on `127.0.0.1:55434` with
   `databaseDir = .e2e/pgdata-round3`, `persistent: false`;
2. applies the checked-in Prisma baseline
   `prisma/migrations_postgres/0001_baseline/migration.sql`;
3. applies the audit-only schema
   `prisma/audit-round3/0001_audit_journal.sql`;
4. runs the harness;
5. stops the cluster and deletes the data directory.

There is no Supabase URL, no production credential and no outbound network.

## Audit tables (15)

| Table | Purpose |
|---|---|
| `audit_account` | chart of accounts |
| `audit_journal_entry` | immutable, idempotent journal header |
| `audit_journal_line` | debit/credit lines |
| `audit_balance` | merchant balance mirror (non-negative) |
| `audit_withdrawal` | F-06 withdrawal lifecycle + lease |
| `audit_refundable` | F-09 refund ceiling per payment |
| `audit_refund` | F-09 refund lifecycle |
| `audit_auto_payout_run` | F-07 scheduled payout idempotency |
| `audit_payout_batch` | F-19 batch header + fee snapshot |
| `audit_payout_item` | per-recipient rows (1..500) |
| `audit_payout_job` | queue jobs + lease |
| `audit_webhook_event` | NEW-02 replay store |
| `audit_provider_op` | provider uncertainty reconciliation |
| `audit_operator_float` | F-08 profit surplus |
| `audit_operator_forward` | F-08 forwarded profit ledger |

## Constraints that do the real work

* `audit_withdrawal_idempotency_unique`, partial unique `tx_hash`.
* `audit_refund_idempotency_unique`, partial unique `tx_hash`.
* `audit_auto_payout_idempotency_unique`.
* `audit_payout_batch_idempotency_unique`; `recipient_count BETWEEN 1 AND 500`.
* `audit_payout_job_unique_item (batch_id, item_idx)`.
* `audit_webhook_event_unique (merchant_id, event_id)`.
* `audit_provider_op_idempotency_unique`, partial unique `tx_hash`.
* `audit_operator_forward_idempotency_unique`.
* Deferred balanced-entry constraint trigger (23514).
* Immutability triggers on journal entry/line (23514).
* `NUMERIC(38,0)` everywhere money is stored; `CHECK` non-negative.

## Restart persistence

The harness closes the client, reconnects, and re-reads the journal. The entry
count is unchanged, proving the data survives a client restart. The cluster
itself is torn down at the end; durability across a database restart is a
property of PostgreSQL, not claimed as an application feature here.

## Existing Prisma PostgreSQL integration

`npm run postgres-test` independently applied the production baseline and
asserted **52 checks** covering schema, constraints, session/security tables,
the rate-limit RPC, referential actions, cascade deletes, logical backup and
restore, and rollback behaviour. Result: **52 passed, 0 failed**.

## Evidence

* `docs/audit/evidence/round3/postgres-round3.log` — 152 assertions.
* `docs/audit/evidence/round3/postgres-test.log` — 52 assertions.
* `docs/audit/evidence/round3/round3-postgres-evidence.json` — table and row
  counts, trial-balance and reconciliation status.