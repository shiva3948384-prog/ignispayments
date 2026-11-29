# Database Migration Strategy

Status: **documented + baselined** (Round 2). Production has **not** been
migrated and no migration has been applied to any live database. Applying the
Postgres baseline/function to production is an operator step that requires
explicit approval.

## 1. Background — why this exists

Until Round 2 the production database was kept in sync with a single command:

```
npm run db:push:prod      # prisma db push against Supabase Postgres
```

`prisma db push` is fast and convenient, but it has two enterprise-grade
weaknesses:

1. **No history.** Nothing records what changed, when, or in what order. Two
   environments can silently drift.
2. **No dry-run / rollback.** A destructive change is applied immediately with
   no reviewable plan.

This document introduces a versioned, reviewable migration path **without**
changing the current source-of-truth model.

## 2. Source-of-truth model (unchanged)

| Layer | Artefact | Role |
| --- | --- | --- |
| 1 | `prisma/schema.prisma` (SQLite) | **Single source of truth.** Never edit the Postgres file by hand. |
| 2 | `prisma/schema.postgres.prisma` | Derived by `node scripts/postgres-schema.mjs` (swaps the provider). Gitignored. |
| 3 | `prisma/migrations_sqlite/0001_baseline/migration.sql` | Generated baseline DDL for the offline tests / local dev. |
| 4 | `prisma/migrations_postgres/0001_baseline/migration.sql` | Generated baseline DDL for Postgres. |
| 5 | `prisma/manual-*.sql` | Hand-written, **not** auto-applied: schema-additions and SQL functions that `db push` cannot express. |

Regenerate (2)–(4) from (1):

```bash
node scripts/postgres-schema.mjs
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma      --script > prisma/migrations_sqlite/0001_baseline/migration.sql
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.postgres.prisma --script > prisma/migrations_postgres/0001_baseline/migration.sql
```

The baselines are validated by `scripts/migration-test.ts` (`npm run
migration-test`), which runs fully offline against throw-away in-memory SQLite
databases.

## 3. Versioned-change workflow (going forward)

For every schema change:

1. Edit `prisma/schema.prisma` (SQLite) only.
2. Run `npx prisma generate` (client) and `node scripts/postgres-schema.mjs`.
3. Produce a forward migration and **review the SQL before it runs**:

   ```bash
   npx prisma migrate diff \
     --from-schema-datamodel <previous schema> \
     --to-schema-datamodel prisma/schema.prisma \
     --script > prisma/migrations_sqlite/0002_<slug>/migration.sql
   ```

4. If the change needs raw SQL (e.g. a function, a partial index, a backfill),
   add a numbered `prisma/manual-<date><letter>-<slug>.sql`.
5. Run the offline gates: `npm run migration-test`, `npm test`, `npx tsc
   --noEmit`, `npm run build`.
6. Apply to **staging** first, then production — both gated by approval.

### SQLite vs Postgres

SQLite and Postgres have different DDL dialects, so the two baselines are kept
in separate folders. The SQLite baseline is the one exercised automatically;
the Postgres baseline is checked **structurally** offline (every model has a
`CREATE TABLE`) because no Postgres server runs in verifications. Applying it to
a real Postgres instance is a manual, approved step.

## 4. Pre-apply checklist (production)

- [ ] Snapshot / point-in-time backup taken and restorable (Supabase → confirm
      the latest daily backup and the PITR window).
- [ ] Migration SQL reviewed line by line; no `DROP TABLE`/`DROP COLUMN` of a
      populated column without an explicit data-safety note.
- [ ] Additive changes preferred: `ADD COLUMN ... NOT NULL DEFAULT ...` so
      existing rows are valid.
- [ ] A rollback path exists (see below) and has been dry-run on staging.
- [ ] `NOTIFY pgrst, 'reload schema'` included where a manual column/function
      is added so PostgREST picks it up.
- [ ] Deploy the matching application build immediately before/after the schema
      step, and watch error rates.

## 5. Rollback

- **Additive migration** (new table / new nullable-or-defaulted column):
  rollback = drop the object (safe while no code depends on it). Validated in
  `scripts/migration-test.ts` (add column → rows preserved → drop column → row
  preserved).
- **Data backfill**: keep the pre-backfill values in a shadow column or a
  backup table before overwriting.
- **Destructive change**: never in a single step. Expand → migrate data →
  contract across separate, individually reversible releases.
- **Restore path**: Supabase point-in-time recovery / daily backup restore is
  the last resort; document the exact target timestamp before applying.

## 6. What is NOT done here

- The Postgres baseline and `manual-*.sql` files are **not** applied to
  production in Round 2. `db:push:prod` remains the current production path
  until the operator elects to switch.
- Prisma's `_prisma_migrations` history table is **not** introduced in
  production yet — switching to `prisma migrate deploy` changes the production
  workflow and needs a maintenance window and approval.

### 6.1 Round 5 — baseline stamping and drift detection (isolated)

The stamping operation is now **exercised against a real PostgreSQL cluster** in
`scripts/postgres-integration.mjs` (throw-away `embedded-postgres` under
`.e2e/pgdata`, loopback only). The test:

1. creates Prisma's `_prisma_migrations` table with its real column shape and
   inserts a `0001_baseline` row whose `checksum` is the SHA-256 of the baseline
   SQL (the write `prisma migrate resolve --applied 0001_baseline` performs);
2. asserts the row is present, the checksum matches, `finished_at` is set, and a
   duplicate primary key is rejected (`23505`);
3. computes a **deterministic schema fingerprint** (SHA-256 of
   `table.column:type` in ordinal order) and asserts it is stable;
4. simulates an out-of-band change (`ALTER TABLE "Merchant" ADD COLUMN`), asserts
   the fingerprint **changes** (drift detected), then reverts and asserts it
   returns to baseline;
5. writes the fingerprint to `.e2e/pg-schema-fingerprint.txt` for the report.

The production stamp itself remains an **operator step** that requires the
approved maintenance window; only the *mechanics* are tested here.

## 7. Verification evidence

| Check | Command | Result |
| --- | --- | --- |
| Baseline inits a clean DB, indexes + FKs created | `npm run migration-test` | 39 assertions pass |
| Baseline reproducible (two fresh DBs identical) | `npm run migration-test` | pass |
| Additive migration preserves rows | `npm run migration-test` | pass |
| Rollback preserves rows | `npm run migration-test` | pass |
| Postgres baseline has every model table | `npm run migration-test` | pass |
| Real Postgres baseline applies + is reproducible | `npm run postgres-test` | pass |
| `_prisma_migrations` stamp write works (isolated) | `npm run postgres-test` | pass (Round 5) |
| Schema fingerprint is deterministic | `npm run postgres-test` | pass (Round 5) |
| Out-of-band schema drift is detected | `npm run postgres-test` | pass (Round 5) |
| Logical backup/restore round-trips | `npm run postgres-test` | pass |
| Transactional DDL rolls back cleanly | `npm run postgres-test` | pass |

All of the above run against in-memory/temp SQLite or a throw-away loopback
Postgres cluster; no production database or real data is touched.

---

## Deployment Status

- **Deployed this round?** **NO** (Round 5) — migration work is local and isolated only.
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (rollback `f82af645-41f5-476e-bcee-948138424199`).
- **Production DB:** not modified; `_prisma_migrations` baseline still unstamped.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
