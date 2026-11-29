// Versioned-migration validation — fully isolated.
//
//   npx tsx scripts/migration-test.ts   (or: npm run migration-test)
//
// It never touches `prisma/dev.db`, Supabase, or any real data. It creates
// throw-away in-memory SQLite databases from the baseline migration in
// `prisma/migrations_sqlite/0001_baseline/migration.sql` and checks:
//   * a clean database initialises (every Prisma model gets its table);
//   * indexes and foreign keys are created;
//   * the baseline is reproducible (two fresh DBs are byte-identical in DDL);
//   * an additive migration preserves existing synthetic rows;
//   * an additive migration can be rolled back (DROP COLUMN) without data loss.
//
// Postgres is validated structurally (the generated Postgres baseline is
// inspected) because no Postgres server is available offline. Applying it to a
// real database is an operator step, gated by approval.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schemaPath = path.join(root, "prisma", "schema.prisma");
const sqliteBaseline = path.join(
  root,
  "prisma",
  "migrations_sqlite",
  "0001_baseline",
  "migration.sql",
);
const pgBaseline = path.join(
  root,
  "prisma",
  "migrations_postgres",
  "0001_baseline",
  "migration.sql",
);

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

/** Naive but safe for Prisma-generated DDL: split on statement terminators. */
function statements(sql: string): string[] {
  return sql
    .split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
    .filter((s) => s.length > 0);
}

function applyBaseline(sql: string): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const stmt of statements(sql)) db.exec(stmt);
  return db;
}

function tables(db: DatabaseSync): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all() as { name: string }[];
  return rows.map((r) => r.name);
}

function ddlSnapshot(db: DatabaseSync): string {
  const rows = db
    .prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name")
    .all() as { sql: string }[];
  return rows.map((r) => r.sql).join("\n");
}

function main(): void {
  check("sqlite baseline exists", existsSync(sqliteBaseline));
  const modelNames = [...readFileSync(schemaPath, "utf8").matchAll(/^model\s+(\w+)/gm)].map(
    (m) => m[1],
  );
  check("schema declares models", modelNames.length > 0, `found ${modelNames.length}`);

  const sql = readFileSync(sqliteBaseline, "utf8");

  // ---- clean initialisation ------------------------------------------------
  console.log("clean database initialisation");
  const db = applyBaseline(sql);
  const present = new Set(tables(db));
  for (const model of modelNames) {
    check(`table for ${model}`, present.has(model));
  }

  // ---- indexes -------------------------------------------------------------
  console.log("indexes");
  const indexRows = db
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  check("indexes were created", indexRows.length > 0, `${indexRows.length} indexes`);

  // ---- foreign keys --------------------------------------------------------
  console.log("foreign keys");
  const fk = db.prepare('PRAGMA foreign_key_list("Payment")').all() as {
    table: string;
    from: string;
  }[];
  check("Payment.merchantId -> Merchant", fk.some((r) => r.table === "Merchant"));
  const fkSession = db.prepare('PRAGMA foreign_key_list("Session")').all() as {
    table: string;
  }[];
  check("Session.merchantId -> Merchant", fkSession.some((r) => r.table === "Merchant"));

  // ---- reproducibility -----------------------------------------------------
  console.log("reproducibility");
  const db2 = applyBaseline(sql);
  check("two fresh databases produce identical DDL", ddlSnapshot(db) === ddlSnapshot(db2));

  // ---- data preservation + additive migration + rollback -------------------
  console.log("synthetic data preservation and rollback");
  const data = applyBaseline(sql);
  data.exec(
    `INSERT INTO "Merchant" ("id","email","passwordHash","name") VALUES ('m1','a@b.co','hash','Shop')`,
  );
  data.exec(
    `INSERT INTO "Payment" ("id","merchantId","currencyId","symbol","network","decimals","derivationIndex","address","amount","baseAmount","feeAmount","networkFee","netAmount","status","expiresAt","createdAt","updatedAt")
     VALUES ('p1','m1','USDT.BEP20','USDT','BEP20',18,0,'0xabc','10','9.9','0.05','0.01','9.84','waiting','2030-01-01','2026-01-01','2026-01-01')`,
  );

  // Simulate a forward (additive) migration.
  data.exec('ALTER TABLE "Merchant" ADD COLUMN "syntheticNote" TEXT');
  const merchantCols = (
    data.prepare('PRAGMA table_info("Merchant")').all() as { name: string }[]
  ).map((r) => r.name);
  check("additive column added", merchantCols.includes("syntheticNote"));

  const merchantCount = (
    data.prepare('SELECT COUNT(*) AS c FROM "Merchant"').get() as { c: number }
  ).c;
  const paymentCount = (
    data.prepare('SELECT COUNT(*) AS c FROM "Payment"').get() as { c: number }
  ).c;
  check("rows preserved after additive migration", merchantCount === 1 && paymentCount === 1);

  // Simulate the rollback of that migration.
  data.exec('ALTER TABLE "Merchant" DROP COLUMN "syntheticNote"');
  const afterDrop = (
    data.prepare('PRAGMA table_info("Merchant")').all() as { name: string }[]
  ).map((r) => r.name);
  const stillThere = (
    data.prepare('SELECT COUNT(*) AS c FROM "Merchant"').get() as { c: number }
  ).c;
  check("rollback removed the column", !afterDrop.includes("syntheticNote"));
  check("rollback preserved the row", stillThere === 1);

  // ---- postgres baseline (structural only) ---------------------------------
  console.log("postgres baseline (structural)");
  check("postgres baseline exists", existsSync(pgBaseline));
  if (existsSync(pgBaseline)) {
    const pg = readFileSync(pgBaseline, "utf8");
    for (const model of modelNames) {
      check(`postgres CREATE TABLE ${model}`, new RegExp(`CREATE TABLE "${model}"`).test(pg));
    }
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
