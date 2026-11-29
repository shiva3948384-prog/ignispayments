# IgnisPayments — PostgreSQL Integration Report (Round 4)

- **Date:** 2026-11-29
- **Task:** Round 4, Task 4 — verify the database layer against a **real**
  PostgreSQL server, not only SQLite.
- **Engine:** real `postgres.exe` from `@embedded-postgres/windows-x64`
  (PostgreSQL 19, Windows x64), spawned programmatically by
  `embedded-postgres`.
- **Result:** **43 / 43 checks passed** (`node scripts/postgres-integration.mjs`).

> **Isolation guarantee.** The cluster is a throw-away instance created under
> `cryptopay/.e2e/pgdata`, bound to `127.0.0.1:55432`, initialised with
> `initdb --encoding=UTF8 --locale=C`, and **stopped and deleted** at the end of
> the run (its `finally` block always runs). It **never** connects to Supabase,
> the production database, or any networked server. All rows are synthetic
> (`m1@test.local`, `PG-ORDER-1`, addresses starting `TPgSynthetic…`). No live
> financial operation is executed.

## 1. Why this matters

Rounds 1–3 tested schema and migrations against **isolated SQLite** only
(`scripts/migration-test.ts`). The production database is **PostgreSQL
(Supabase)**. SQLite and Postgres differ in type affinity, `TIMESTAMP(3)`
handling, unique-index and foreign-key enforcement, and PL/pgSQL functions. This
round closes that gap with a genuine Postgres engine.

## 2. What was verified

### 2.1 Schema initialisation (16 checks)
- Connection to the isolated cluster succeeds.
- The checked-in baseline `prisma/migrations_postgres/0001_baseline/migration.sql`
  applies cleanly.
- All **14 tables** exist: `Merchant`, `ApiKey`, `Payment`, `Counter`,
  `WebhookDelivery`, `SweepDestination`, `Sweep`, `Setting`, `Withdrawal`,
  `Refund`, `PaymentLink`, `Session`, `SecurityEvent`, `RateLimit`.
- Indexes created (≥20) and foreign-key constraints created (≥10).

### 2.2 Migration reproducibility (3 checks)
- Dropping and re-creating `public` and re-applying the baseline yields an
  **identical** table, index, and foreign-key count. The migration is
  deterministic, not order-fragile.

### 2.3 `rate_limit_hit` RPC — real PL/pgSQL (4 checks)
- `prisma/manual-2026-11-28e-rate-limit.sql` installs the function
  (`pg_proc` has exactly one `rate_limit_hit`).
- First call in a window returns `count = 1`; second returns `count = 2`.
- Calling with a timestamp past the window start **resets** the counter to `1`.
  This is the exact fixed-window behaviour the distributed limiter
  (`src/lib/ratelimit-store.ts`) depends on — now proven on Postgres, not mocked.

### 2.4 Data integrity and constraints (11 checks)
- A synthetic merchant, API key, payment, session and security event round-trip
  through the schemas.
- A payment **joins back to its merchant** and preserves its `orderId`.
- **Unique email** violation raises SQLSTATE `23505`.
- **Foreign-key** violation raises `23503`.
- **Not-null** violation raises `23502`.
- A **revoked session** (`revokedAt` set) is excluded by the active-session
  query — the storage half of the revocation guarantee.
- A **security event** stores its type and stores the sender IP only as a
  **hash** (`ip-hash-1`), never a raw IP.
- The `RateLimit` table increments per key and enforces key uniqueness (`23505`).

### 2.5 Referential actions (1 check)
- Deleting a merchant **cascades** to its sessions (no orphans), matching the
  Prisma `onDelete: Cascade` declaration.

### 2.6 Logical backup / restore (4 checks)
- A JSON logical snapshot of `Merchant`, `ApiKey`, `Payment`, `Session`,
  `SecurityEvent`, `RateLimit` is written to `.e2e/pg-backup.json`.
- It is replayed into a **second** database (`ignis_restore`) created from the
  same baseline.
- Restored row counts match; the restored payment keeps its `orderId` **and** its
  merchant join; the restored database still **enforces foreign keys** (`23503`).

### 2.7 Rollback behaviour (2 checks)
- DDL inside a transaction (`BEGIN … CREATE TABLE … ROLLBACK`) leaves **no**
  trace (`to_regclass` returns null) — schema changes are transactional.
- Existing data is intact after the rollback.

## 3. Findings

| Finding | Severity | Status |
|---|---|---|
| Postgres baseline applies and is reproducible | — | **RESOLVED_AND_VERIFIED** |
| Constraints (unique/FK/not-null) enforced by the real engine | — | **RESOLVED_AND_VERIFIED** |
| `rate_limit_hit` fixed-window RPC works on real PL/pgSQL | — | **RESOLVED_AND_VERIFIED** |
| Cascade delete + session revocation at storage layer | — | **RESOLVED_AND_VERIFIED** |
| Logical backup restores to a fully-constrained database | — | **RESOLVED_AND_VERIFIED** |
| Production `_prisma_migrations` history is still unstamped; tables were added additively | Medium | **PARTIALLY_RESOLVED** — real-engine proof done; stamping a baseline in prod needs an approved maintenance window (not this round) |

## 4. Honest limits

- This is an **isolated local** Postgres 19; the **production** instance is
  Supabase Postgres and was **not** touched. Engine-version-specific behaviour
  and Supabase extensions (RLS, `auth`, extensions) were not exercised.
- No production data was read, written, or backed up here.
- The baseline **stamp** (`_prisma_migrations`) remains a deliberate, approved
  operational step — see `docs/database/MIGRATION_STRATEGY.md`.

## 5. Reproduction

```sh
# from cryptopay/
npm run postgres-test        # scripts/postgres-integration.mjs
```

The script is registered in `package.json` and needs no network access beyond
the already-installed npm packages.

---

## Deployment Status

- **Deployed this round?** **NO** — database work is local and isolated only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** **not modified**.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
