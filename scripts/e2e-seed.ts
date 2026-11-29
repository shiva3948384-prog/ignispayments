// Builds an ISOLATED, synthetic database for browser/accessibility tests.
//
//   npx tsx scripts/e2e-seed.ts
//
// It NEVER touches prisma/dev.db, the Supabase Postgres database, real wallets
// or real balances. Everything lives under `.e2e/` and uses a throw-away SQLite
// file created from the checked-in baseline migration.
//
// The browser suite starts `next start` against this database with synthetic
// credentials. No live/customer data is read or written.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const e2eDir = path.join(root, ".e2e");
const dbPath = path.join(e2eDir, "e2e.db");
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;

// Synthetic account — deliberately not a real mailbox/domain.
export const E2E_MERCHANT = {
  id: "e2e_merchant_1",
  email: "e2e.merchant@ignis.test",
  password: "E2e!Passw0rd-2026",
  name: "E2E Synthetic Store",
};

function statements(sql: string): string[] {
  return sql
    .split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
    .filter((s) => s.length > 0);
}

async function main(): Promise<void> {
  // Remove only the files we regenerate. Deleting the whole directory is
  // fragile on Windows: any process holding a handle inside `.e2e` (for
  // example a log file being tailed) turns the recursive delete into EPERM.
  mkdirSync(e2eDir, { recursive: true });
  for (const name of ["e2e.db", "e2e.db-journal", "e2e.db-wal", "e2e.db-shm"]) {
    try {
      rmSync(path.join(e2eDir, name), { force: true });
    } catch {
      /* a locked leftover must not abort the seed */
    }
  }

  // 1. Create the schema from the checked-in SQLite baseline.
  const baseline = readFileSync(
    path.join(root, "prisma", "migrations_sqlite", "0001_baseline", "migration.sql"),
    "utf8",
  );
  const db = new DatabaseSync(dbPath);
  for (const stmt of statements(baseline)) db.exec(stmt);
  db.close();

  // 2. Seed synthetic rows through Prisma so DateTime/enum encoding matches the
  //    real client exactly.
  process.env.DATABASE_URL = dbUrl;
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });

  // Compute the PBKDF2 hash LOCALLY (same format as src/lib/crypto.ts's offline
  // fallback). Deliberately do NOT call the app's hashPassword(): importing the
  // app stack can auto-load `.env`, which would make it use the real Supabase
  // password-hashing RPC. This keeps the seed 100% offline.
  const { pbkdf2Sync, randomBytes } = await import("node:crypto");
  const iterations = 100_000;
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(E2E_MERCHANT.password, salt, iterations, 32, "sha256");
  const passwordHash = `pbkdf2$${iterations}$${salt.toString("hex")}$${derived.toString("hex")}`;

  await prisma.merchant.create({
    data: {
      id: E2E_MERCHANT.id,
      email: E2E_MERCHANT.email,
      passwordHash,
      name: E2E_MERCHANT.name,
      emailVerified: true,
      webhookSecret: "whsec_e2e_synthetic_only",
      feeMode: "payer",
    },
  });

  await prisma.apiKey.create({
    data: {
      id: "e2e_key_1",
      merchantId: E2E_MERCHANT.id,
      label: "Synthetic key",
      keyHash: "e2e".padEnd(64, "0"),
      keyLast4: "TEST",
    },
  });

  const now = Date.now();
  await prisma.payment.create({
    data: {
      id: "e2e_payment_1",
      merchantId: E2E_MERCHANT.id,
      orderId: "E2E-ORDER-1",
      currencyId: "USDT.TRC20",
      symbol: "USDT",
      network: "TRC20",
      decimals: 6,
      amount: "50",
      amountReceived: "50",
      baseAmount: "50",
      feeAmount: "0",
      networkFee: "0.01",
      netAmount: "50",
      address: "TE2eSyntheticAddressOnly000000000",
      derivationIndex: 900001,
      status: "finished",
      confirmations: 19,
      expiresAt: new Date(now + 60 * 60_000),
      createdAt: new Date(now - 24 * 60 * 60_000),
    },
  });
  await prisma.payment.create({
    data: {
      id: "e2e_payment_2",
      merchantId: E2E_MERCHANT.id,
      orderId: "E2E-ORDER-2",
      currencyId: "BTC.BTC",
      symbol: "BTC",
      network: "Bitcoin",
      decimals: 8,
      amount: "0.0005",
      amountReceived: "0",
      baseAmount: "0.0005",
      feeAmount: "0.0000025",
      networkFee: "0.01",
      netAmount: "0.0004975",
      address: "bc1qE2eSyntheticAddressOnly000000000",
      derivationIndex: 900002,
      status: "waiting",
      confirmations: 0,
      expiresAt: new Date(now + 60 * 60_000),
      createdAt: new Date(now - 60 * 60_000),
    },
  });

  await prisma.$disconnect();

  // 3. Mock blog content (Supabase Storage stand-in) so the article route and
  //    its social metadata render without any network dependency.
  const posts = {
    version: 1,
    posts: [
      {
        id: "e2e_post_1",
        slug: "e2e-synthetic-article",
        title: "Accept Crypto Payments with One API (E2E fixture)",
        excerpt: "Synthetic fixture article used by the isolated browser suite.",
        content:
          "# Synthetic fixture\n\nThis article exists only in the isolated E2E database.\n\n- One API\n- 18 coins\n- USDT-BEP20 settlement\n",
        coverImage: null,
        tags: "testing,e2e",
        author: "E2E Fixture",
        status: "published",
        seoTitle: null,
        seoDescription: null,
        publishedAt: "2026-11-01T00:00:00.000Z",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      },
    ],
  };
  writeFileSync(path.join(e2eDir, "posts.json"), JSON.stringify(posts, null, 2));

  console.log(`[e2e] seeded ${dbPath}`);
  console.log(`[e2e] merchant=${E2E_MERCHANT.email}`);
  if (process.env.E2E_PRINT_URL) console.log(dbUrl);
  // Silence unused import warnings on old TS setups.
  void os;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});