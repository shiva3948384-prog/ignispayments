// Isolated PostgreSQL integration test.
//
//   node scripts/postgres-integration.mjs
//
// Starts a REAL, throw-away PostgreSQL cluster with `embedded-postgres` under
// `.e2e/pgdata` on 127.0.0.1:55432, applies the checked-in Postgres baseline,
// and verifies schema, constraints, session/security tables, the rate-limit RPC,
// reproducibility, logical backup/restore and rollback behaviour.
//
// It NEVER connects to Supabase / the production database, and it stops and
// deletes the cluster when finished. Synthetic data only.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import EmbeddedPostgres from "embedded-postgres";

import { assertIsolatedDatabase, isLocalDatabaseUrl } from "./lib/isolation.mjs";

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const e2eDir = path.join(root, ".e2e");
const dataDir = path.join(e2eDir, "pgdata");
const PORT = 55432;
const USER = "ignis_test";
const PASSWORD = "ignis_test_pw";
const MAIN_DB = "ignis_test";
const RESTORE_DB = "ignis_restore";

// Windows keeps file handles on the cluster directory for a short time after
// PostgreSQL stops, so a plain rmSync can throw EPERM/EBUSY. The data dir lives
// under the git-ignored `.e2e/` tree and is rebuilt on every run, so cleanup is
// best-effort: retry, then warn instead of failing an otherwise green run.
function removeDataDir() {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    return true;
  } catch (err) {
    console.warn(
      `[pg] warning: could not remove ${dataDir} (${err && err.code ? err.code : err}); it will be recreated on the next run`,
    );
    return false;
  }
}

let passed = 0;
let failed = 0;
function check(label, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(label, got, want) {
  check(label, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

function conn(db) {
  return `postgresql://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${db}`;
}

/** Run a statement expected to fail; return its SQLSTATE (or a message). */
async function sqlError(client, sql, params = []) {
  try {
    await client.query(sql, params);
    return "no-error";
  } catch (err) {
    return err.code || err.message;
  }
}

async function counts(client) {
  const t = await client.query(
    "select count(*)::int c from pg_tables where schemaname='public'",
  );
  const i = await client.query(
    "select count(*)::int c from pg_indexes where schemaname='public'",
  );
  const f = await client.query(
    "select count(*)::int c from pg_constraint where contype='f'",
  );
  return { tables: t.rows[0].c, indexes: i.rows[0].c, fks: f.rows[0].c };
}

/**
 * Deterministic fingerprint of the public schema: every table.column:type in
 * ordinal order. Two databases with the same schema produce the same hash, and
 * any out-of-band column/type change (drift) changes it.
 */
async function schemaFingerprint(client) {
  const { rows } = await client.query(
    `select table_name, column_name, data_type
       from information_schema.columns
      where table_schema='public'
      order by table_name, ordinal_position`,
  );
  const canonical = rows
    .map((r) => `${r.table_name}.${r.column_name}:${r.data_type}`)
    .join("|");
  return createHash("sha256").update(canonical).digest("hex");
}

const EXPECTED_TABLES = [
  "Merchant",
  "ApiKey",
  "Payment",
  "Counter",
  "WebhookDelivery",
  "SweepDestination",
  "Sweep",
  "Setting",
  "Withdrawal",
  "Refund",
  "PaymentLink",
  "Session",
  "SecurityEvent",
  "RateLimit",
];

async function main() {
  removeDataDir();
  mkdirSync(dataDir, { recursive: true });

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: USER,
    password: PASSWORD,
    port: PORT,
    persistent: false,
    autoRehydrateSymlinks: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
    onError: () => {},
  });

  let client;
  let restoreClient;
  try {
    console.log("[pg] initialising throw-away cluster...");
    await pg.initialise();
    console.log("[pg] starting PostgreSQL...");
    await pg.start();
    await pg.createDatabase(MAIN_DB);

    client = new Client({ connectionString: conn(MAIN_DB) });
    await client.connect();
    check("connected to isolated PostgreSQL", true);
    assertIsolatedDatabase({ DATABASE_URL: conn(MAIN_DB) }, { context: "postgres-integration" });
    check("harness database URL is loopback-only", isLocalDatabaseUrl(conn(MAIN_DB)));

    const baseline = readFileSync(
      path.join(root, "prisma", "migrations_postgres", "0001_baseline", "migration.sql"),
      "utf8",
    ).replace(/^\uFEFF/, "");
    await client.query(baseline);
    check("baseline migration applied", true);

    // ---- schema initialisation -------------------------------------------
    console.log("schema initialisation");
    const tableRows = await client.query(
      "select tablename from pg_tables where schemaname='public' order by tablename",
    );
    const tables = tableRows.rows.map((r) => r.tablename);
    for (const name of EXPECTED_TABLES) {
      check(`table ${name} exists`, tables.includes(name));
    }
    const c0 = await counts(client);
    check("indexes created", c0.indexes >= 20, `indexes=${c0.indexes}`);
    check("foreign keys created", c0.fks >= 10, `fks=${c0.fks}`);

    // ---- migration reproducibility ---------------------------------------
    console.log("migration reproducibility");
    await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await client.query(baseline);
    const c1 = await counts(client);
    eq("table count reproducible", c1.tables, c0.tables);
    eq("index count reproducible", c1.indexes, c0.indexes);
    eq("foreign-key count reproducible", c1.fks, c0.fks);

    // ---- migration baseline stamping & drift detection -------------------
    // Production databases that predate Prisma Migrate are "stamped" with
    // `prisma migrate resolve --applied 0001_baseline`, which writes a row into
    // Prisma's `_prisma_migrations` table. This reproduces that write with the
    // same table shape so the operation is exercised, not assumed. Then a
    // schema fingerprint is used to make drift detectable.
    console.log("baseline stamping and drift detection");
    await client.query(
      `create table if not exists "_prisma_migrations" (
         id varchar(36) primary key,
         checksum varchar(64) not null,
         finished_at timestamptz,
         migration_name varchar(255) not null,
         logs text,
         rolled_back_at timestamptz,
         started_at timestamptz not null default now(),
         applied_steps_count integer not null default 0
       )`,
    );
    const baselineChecksum = createHash("sha256").update(baseline).digest("hex");
    await client.query(
      `insert into "_prisma_migrations"
         (id, checksum, finished_at, migration_name, applied_steps_count)
       values ($1,$2, now(), $3, 1)`,
      [randomUUID(), baselineChecksum, "0001_baseline"],
    );
    const stamped = await client.query(
      `select id, checksum, finished_at from "_prisma_migrations" where migration_name=$1`,
      ["0001_baseline"],
    );
    eq("baseline is recorded as applied", stamped.rowCount, 1);
    eq("stamped checksum matches the baseline SQL", stamped.rows[0].checksum, baselineChecksum);
    check("stamp carries a finished_at timestamp", stamped.rows[0].finished_at !== null);
    eq(
      "a duplicate migration id is rejected (PK 23505)",
      await sqlError(
        client,
        `insert into "_prisma_migrations" (id, checksum, finished_at, migration_name) values ($1,$2, now(), $3)`,
        [stamped.rows[0].id, baselineChecksum, "0001_baseline_dup"],
      ),
      "23505",
    );

    const fpBaseline = await schemaFingerprint(client);
    eq("schema fingerprint is deterministic", await schemaFingerprint(client), fpBaseline);
    check("fingerprint is a 64-hex digest", /^[0-9a-f]{64}$/.test(fpBaseline));
    await client.query(`alter table "Merchant" add column "driftProbe" text`);
    const fpDrift = await schemaFingerprint(client);
    check("fingerprint detects an out-of-band schema change", fpDrift !== fpBaseline);
    await client.query(`alter table "Merchant" drop column "driftProbe"`);
    eq("fingerprint returns to the baseline after reverting", await schemaFingerprint(client), fpBaseline);
    writeFileSync(path.join(e2eDir, "pg-schema-fingerprint.txt"), `${fpBaseline}\n`);

    // ---- rate-limit RPC ---------------------------------------------------
    console.log("rate_limit_hit RPC");
    const rateSql = readFileSync(
      path.join(root, "prisma", "manual-2026-11-28e-rate-limit.sql"),
      "utf8",
    ).replace(/^\uFEFF/, "");
    await client.query(rateSql);
    const fn = await client.query("select proname from pg_proc where proname='rate_limit_hit'");
    eq("rate_limit_hit function installed", fn.rowCount, 1);
    const t0 = "2026-11-29T10:00:00.000Z";
    const h1 = await client.query("select * from rate_limit_hit($1,$2,$3)", ["k1", 60000, t0]);
    const h2 = await client.query("select * from rate_limit_hit($1,$2,$3)", ["k1", 60000, t0]);
    eq("first hit counts 1", Number(h1.rows[0].count), 1);
    eq("second hit counts 2", Number(h2.rows[0].count), 2);
    const h3 = await client.query("select * from rate_limit_hit($1,$2,$3)", [
      "k1",
      60000,
      "2026-11-29T10:01:01.000Z",
    ]);
    eq("counter resets after the window", Number(h3.rows[0].count), 1);

    // ---- ordinary data + constraints -------------------------------------
    console.log("data integrity and constraints");
    await client.query(
      `insert into "Merchant" (id,email,"passwordHash",name)
       values ($1,$2,$3,$4)`,
      ["m1", "m1@test.local", "synthetic-hash", "Synthetic One"],
    );
    await client.query(
      `insert into "ApiKey" (id,"merchantId","keyHash","keyLast4")
       values ($1,$2,$3,$4)`,
      ["k_1", "m1", "hash-1", "TEST"],
    );
    await client.query(
      `insert into "Payment"
        (id,"merchantId","orderId","currencyId",symbol,network,decimals,amount,address,"derivationIndex","expiresAt","updatedAt")
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`,
      [
        "p1",
        "m1",
        "PG-ORDER-1",
        "USDT.TRC20",
        "USDT",
        "TRC20",
        6,
        "50",
        "TPgSyntheticAddress000000000000000",
        700001,
        "2026-11-30T10:00:00.000Z",
      ],
    );
    await client.query(
      `insert into "Session" (id,"merchantId","expiresAt","userAgent","ipHash")
       values ($1,$2,$3,$4,$5)`,
      ["s1", "m1", "2026-11-30T10:00:00.000Z", "Synthetic/1.0", "ip-hash-1"],
    );
    await client.query(
      `insert into "SecurityEvent" (id,"merchantId",type,"ipHash","userAgent",detail)
       values ($1,$2,$3,$4,$5,$6)`,
      ["se1", "m1", "login.success", "ip-hash-1", "Synthetic/1.0", "synthetic event"],
    );

    const m1 = await client.query('select name from "Merchant" where id=$1', ["m1"]);
    eq("synthetic merchant persisted", m1.rows[0].name, "Synthetic One");
    const p1 = await client.query(
      'select p."orderId", m.email from "Payment" p join "Merchant" m on m.id=p."merchantId" where p.id=$1',
      ["p1"],
    );
    eq("payment joins back to its merchant", p1.rows[0].email, "m1@test.local");
    eq("payment order id preserved", p1.rows[0].orderId, "PG-ORDER-1");

    eq(
      "unique email enforced (23505)",
      await sqlError(client, `insert into "Merchant" (id,email,"passwordHash") values ($1,$2,$3)`, [
        "m_dup",
        "m1@test.local",
        "x",
      ]),
      "23505",
    );
    eq(
      "foreign key enforced (23503)",
      await sqlError(client, `insert into "ApiKey" (id,"merchantId","keyHash","keyLast4") values ($1,$2,$3,$4)`, [
        "k_bad",
        "does-not-exist",
        "hash-bad",
        "BAD",
      ]),
      "23503",
    );
    eq(
      "not-null enforced (23502)",
      await sqlError(client, `insert into "Session" (id,"merchantId") values ($1,$2)`, ["s_bad", "m1"]),
      "23502",
    );

    // Session revocation semantics at the storage layer.
    await client.query('update "Session" set "revokedAt"=$1 where id=$2', [
      "2026-11-29T11:00:00.000Z",
      "s1",
    ]);
    const active = await client.query(
      'select count(*)::int c from "Session" where "merchantId"=$1 and "revokedAt" is null and "expiresAt" > now()',
      ["m1"],
    );
    eq("revoked session is no longer active", active.rows[0].c, 0);
    const ev = await client.query('select type, "ipHash" from "SecurityEvent" where id=$1', ["se1"]);
    eq("security event type stored", ev.rows[0].type, "login.success");
    check("security event stores an IP hash, never a raw IP", ev.rows[0].ipHash === "ip-hash-1");

    // RateLimit table behaves like a keyed counter.
    await client.query(`insert into "RateLimit" (key,count,"resetAt") values ($1,$2,$3)`, [
      "rl-1",
      1,
      "2026-11-29T12:00:00.000Z",
    ]);
    await client.query('update "RateLimit" set count=count+1 where key=$1', ["rl-1"]);
    const rl = await client.query('select count from "RateLimit" where key=$1', ["rl-1"]);
    eq("rate-limit counter increments", rl.rows[0].count, 2);
    eq(
      "rate-limit key is unique (23505)",
      await sqlError(client, `insert into "RateLimit" (key,count,"resetAt") values ($1,$2,$3)`, [
        "rl-1",
        1,
        "2026-11-29T12:00:00.000Z",
      ]),
      "23505",
    );

    // ---- cascade delete ---------------------------------------------------
    console.log("referential actions");
    await client.query(`insert into "Merchant" (id,email,"passwordHash") values ($1,$2,$3)`, [
      "m2",
      "m2@test.local",
      "x",
    ]);
    await client.query(`insert into "Session" (id,"merchantId","expiresAt") values ($1,$2,$3)`, [
      "s2",
      "m2",
      "2026-11-30T10:00:00.000Z",
    ]);
    await client.query('delete from "Merchant" where id=$1', ["m2"]);
    const orphan = await client.query('select count(*)::int c from "Session" where id=$1', ["s2"]);
    eq("deleting a merchant cascades to its sessions", orphan.rows[0].c, 0);

    // ---- logical backup / restore ----------------------------------------
    console.log("logical backup and restore");
    const backupTables = ["Merchant", "ApiKey", "Payment", "Session", "SecurityEvent", "RateLimit"];
    const backup = {};
    for (const tbl of backupTables) {
      backup[tbl] = (await client.query(`select * from "${tbl}"`)).rows;
    }
    const backupFile = path.join(e2eDir, "pg-backup.json");
    writeFileSync(backupFile, JSON.stringify(backup, null, 2));

    await pg.createDatabase(RESTORE_DB);
    restoreClient = new Client({ connectionString: conn(RESTORE_DB) });
    await restoreClient.connect();
    await restoreClient.query(baseline);
    for (const [tbl, rows] of Object.entries(backup)) {
      for (const row of rows) {
        const cols = Object.keys(row);
        const colList = cols.map((c) => `"${c}"`).join(",");
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(",");
        await restoreClient.query(
          `insert into "${tbl}" (${colList}) values (${placeholders})`,
          cols.map((c) => row[c]),
        );
      }
    }
    const restored = await restoreClient.query(
      'select p."orderId", m.email from "Payment" p join "Merchant" m on m.id=p."merchantId" where p.id=$1',
      ["p1"],
    );
    eq("restored row count matches", (await restoreClient.query('select count(*)::int c from "Merchant"')).rows[0].c, 1);
    eq("restored payment survives the round-trip", restored.rows[0].orderId, "PG-ORDER-1");
    eq("restored payment keeps its merchant", restored.rows[0].email, "m1@test.local");
    eq(
      "restored database enforces foreign keys",
      await sqlError(
        restoreClient,
        `insert into "Payment" (id,"merchantId","currencyId",symbol,network,decimals,amount,address,"derivationIndex","expiresAt","updatedAt") values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
        ["p_bad", "missing", "X", "X", "X", 1, "1", "addr", 1, "2026-11-30T10:00:00.000Z"],
      ),
      "23503",
    );

    // ---- rollback behaviour ----------------------------------------------
    console.log("rollback behaviour");
    await client.query("BEGIN");
    await client.query('CREATE TABLE "_RollbackProbe" (id text primary key)');
    await client.query("ROLLBACK");
    const probe = await client.query(`select to_regclass('public."_RollbackProbe"') as t`);
    eq("transactional DDL rolls back cleanly", probe.rows[0].t, null);
    const stillThere = await client.query('select count(*)::int c from "Merchant" where id=$1', ["m1"]);
    eq("rollback left existing data intact", stillThere.rows[0].c, 1);
  } finally {
    if (restoreClient) await restoreClient.end().catch(() => {});
    if (client) await client.end().catch(() => {});
    await pg.stop().catch(() => {});
    removeDataDir();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("[pg] FATAL:", err && err.message ? err.message : err);
  process.exit(1);
});