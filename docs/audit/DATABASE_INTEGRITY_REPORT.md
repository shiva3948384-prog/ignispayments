# Database Integrity Report

**Harness:** `scripts/migration-test.ts`
**Command:** `npx tsx scripts/migration-test.ts` (via `npm test`)
**Result:** **39 passed, 0 failed**
**Isolation:** throw-away in-memory SQLite databases built from the versioned baseline; Postgres is validated **structurally** (no live Postgres server is available offline).

---

## 1. Schema inventory

### Live models (`prisma/schema.prisma`)

`Merchant`, `ApiKey`, `Payment`, `Counter`, `WebhookDelivery`, `SweepDestination`, `Sweep`, `Setting`, `Withdrawal`, `Refund`, `PaymentLink`, `Session`, `SecurityEvent`, `RateLimit`.

### Proposed models (`prisma/proposed/transparent-payments.prisma`) — **not applied**

`Merchant` (extended), `Subscription`, `MonthlyVolumeTracker`, `Invoice`, `PayoutBatch`, `PayoutItem`, `WebhookLog`.

### Notable integrity constraints (live)

| Constraint | Where |
|---|---|
| `Merchant.email` unique | `schema.prisma:15` |
| `ApiKey.keyHash` unique | `:71` |
| `Payment.address` unique, `Payment.derivationIndex` unique | `:118-119` |
| `Payment @@unique([merchantId, orderId])` | `:154` |
| `Payment @@index([merchantId, createdAt])`, `@@index([status])` | `:152-153` |
| `Session.merchantId` FK → Merchant | migration-test confirms |
| `RateLimit` table present | `:RateLimit` model |

### Missing constraints that matter for money

| Gap | Consequence |
|---|---|
| **No unique partial index** on `Withdrawal(merchantId, status in pending/processing)` | `runPayoutTick` can create two payouts for one balance (F-07) |
| **No `reserved` balance column / reservation table** | proposed mass-payout reservation has no live home |
| **No journal / LedgerEntry model** | XR-01 (derived balances) |
| **No `PayoutBatch` / `PayoutItem` in the live schema** | mass payouts cannot persist until an additive migration is reviewed |

## 2. Migrations

There is **no** `prisma/migrations/` directory. Instead:

| Artefact | Purpose |
|---|---|
| `prisma/migrations_sqlite/0001_baseline/migration.sql` | versioned SQLite baseline |
| `prisma/migrations_postgres/0001_baseline/migration.sql` | versioned Postgres baseline (generated from the SQLite one) |
| `prisma/manual-2026-11-27-email-verify.sql` | additive: email verification columns |
| `prisma/manual-2026-11-28-refunds-links.sql` | additive: Refund + PaymentLink |
| `prisma/manual-2026-11-28b-refund-address.sql` | additive: buyer refund address |
| `prisma/manual-2026-11-28c-tolerance.sql` | additive: underpayment tolerance |
| `prisma/manual-2026-11-28d-autowithdraw.sql` | additive: payout address + auto-withdraw flag |
| `prisma/manual-2026-11-28e-rate-limit.sql` | manual `rate_limit_hit` RPC |
| `prisma/manual-2026-11-29-session-security.sql` | additive: Session / SecurityEvent / RateLimit tables |
| `prisma/edge-functions.sql` | edge helper functions |

**Critical:** the `manual-*.sql` files are **not auto-applied** by a schema push. They are applied deliberately by an operator (`npx prisma db execute ... --file ...` or the Supabase SQL editor). Deploying code that writes to `Session`/`SecurityEvent`/`RateLimit`/`Refund` **before** the corresponding manual SQL is applied will break auth and refunds. This is a documented deploy-order hazard.

## 3. What `migration-test.ts` proves (39 assertions)

| Group | Assertions | Result |
|---|---|---|
| SQLite baseline exists; schema declares models | 2 | ✓ |
| **Clean DB initialises** — a table for all 14 models | 14 | ✓ |
| Indexes created | 1 | ✓ |
| Foreign keys (`Payment.merchantId`, `Session.merchantId`) | 2 | ✓ |
| **Reproducibility** — two fresh DBs produce identical DDL | 1 | ✓ |
| **Additive migration** preserves synthetic rows | 2 | ✓ |
| **Rollback** (`DROP COLUMN`) removes the column, preserves the row | 2 | ✓ |
| **Postgres baseline (structural)** — `CREATE TABLE` for all 14 models | 15 | ✓ |

The reproducibility test is the important one: it means the baseline is deterministic and a rebuild does not silently diverge.

## 4. Transaction usage (live)

The live code performs multi-step money writes **without** wrapping them in `prisma.$transaction` in the critical paths reviewed:

- `runPayoutTick`: `findFirst` → `create` → broadcast → `update` (`payout/index.ts:238-284`).
- `payWithdrawalNow`: `findUnique` → broadcast → `update` (`:384-421`).
- `createRefund`: `findMany` → check → `create` (`refunds.ts:95-155`).

A transaction alone would **not** fix the broadcast-then-write problem (an on-chain send cannot be rolled back), but it would fix the **check-then-create** races (F-07, F-09) when combined with a unique index. The correct pattern is **claim-first + unique index + idempotent reconciliation**, not a naive transaction around a broadcast.

## 5. Proposed mass-payout persistence gaps

The mass-payouts API needs these to be production-safe; none are in the live schema:

1. `PayoutBatch` / `PayoutItem` tables with a status machine.
2. An **atomic** `claimItem` (`UPDATE ... WHERE status IN ('queued')`).
3. An atomic balance `reserve`/`release` (`available - reserved >= amount`).
4. `IdempotencyKey` uniqueness on `(merchantId, key)` with a stored request hash.
5. `MonthlyVolumeTracker @@unique([merchantId, period])` for the fee cap.

The proposed Prisma file declares 1–5 conceptually but is **not migrated**.

## 6. Verdict

The live schema and baselines are **internally consistent and reproducible** (39/39). The integrity gaps are all about **money-safety constraints** (withdrawal uniqueness, reservation, journal) and **deploy ordering** (manual SQL). These are real production blockers, not test failures.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**