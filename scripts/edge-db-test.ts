// Integration test for the edge data layer (Prisma-compatible PostgREST shim).
//
// This talks to the REAL Supabase database, so it is NOT part of `npm test`
// (which must stay hermetic). Run it deliberately:
//
//   node --env-file=.env --import tsx scripts/edge-db-test.ts
//   (or: npm run edge-db-test)
//
// It creates a throwaway merchant + related rows, exercises every query shape
// the app uses, then deletes everything it created. It prints a pass/fail line
// per case and exits non-zero on any failure.

import { createEdgeClient } from "../src/lib/db-edge";
import { hashPassword, verifyPassword } from "../src/lib/crypto";
import { isUniqueViolation } from "../src/lib/db-error";

// The shim is structurally Prisma-compatible but loosely typed; `any` keeps the
// test focused on runtime behaviour rather than mirroring Prisma's generics.
const prisma = createEdgeClient() as any;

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

const stamp = Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
const email = `edge_${stamp}@example.com`;
const counterKey = `edge_test_counter_${stamp}`;
let merchantId: string | null = null;

async function main(): Promise<void> {
  // ---- merchant ----------------------------------------------------------
  const merchant = await prisma.merchant.create({
    data: { email, passwordHash: await hashPassword("correct horse"), name: "Edge Test" },
    select: { id: true, email: true, name: true },
  });
  merchantId = merchant.id;
  check(
    "merchant.create (select)",
    typeof merchant.id === "string" && merchant.email === email && merchant.name === "Edge Test",
  );

  const full = await prisma.merchant.findUnique({ where: { email } });
  check(
    "merchant.findUnique (full row, Date coercion)",
    full?.id === merchant.id && full.createdAt instanceof Date,
    `createdAt=${typeof full?.createdAt}`,
  );

  check("verifyPassword (bcrypt via RPC)", (await verifyPassword("correct horse", full.passwordHash)) === true);
  check("verifyPassword rejects wrong", (await verifyPassword("wrong", full.passwordHash)) === false);

  const sel = await prisma.merchant.findUnique({
    where: { id: merchant.id },
    select: { id: true, email: true, name: true, createdAt: true },
  });
  check("merchant.findUnique (select)", sel.id === merchant.id && sel.createdAt instanceof Date);

  // ---- api key -----------------------------------------------------------
  const keyHash = `hash_test_${stamp}`;
  const apiKey = await prisma.apiKey.create({
    data: {
      merchantId: merchant.id,
      label: "T",
      keyHash,
      keyLast4: "abcd",
    },
  });
  check("apiKey.create (DB defaults)", apiKey.keyHash === keyHash && apiKey.revoked === false);

  const byHash = await prisma.apiKey.findUnique({ where: { keyHash } });
  check("apiKey.findUnique (unique keyHash)", byHash?.id === apiKey.id);

  const keyList = await prisma.apiKey.findMany({
    where: { merchantId: merchant.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      label: true,
      keyHash: true,
      keyLast4: true,
      revoked: true,
      createdAt: true,
      lastUsedAt: true,
    },
  });
  check(
    "apiKey.findMany (select + orderBy + nullable date)",
    keyList.length === 1 && keyList[0].id === apiKey.id && keyList[0].lastUsedAt === null,
  );

  await prisma.apiKey.update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } });
  const used = await prisma.apiKey.findFirst({ where: { id: apiKey.id, merchantId: merchant.id } });
  check("apiKey.update (lastUsedAt)", used.lastUsedAt instanceof Date);

  const revoked = await prisma.apiKey.update({ where: { id: apiKey.id }, data: { revoked: true } });
  check("apiKey.update (boolean)", revoked.revoked === true);

  // ---- counter (atomic increment RPC) ------------------------------------
  const c1 = await prisma.counter.upsert({
    where: { key: counterKey },
    create: { key: counterKey, value: 1 },
    update: { value: { increment: 1 } },
  });
  const c2 = await prisma.counter.upsert({
    where: { key: counterKey },
    create: { key: counterKey, value: 1 },
    update: { value: { increment: 1 } },
  });
  check("counter.upsert (atomic increment)", c1.value === 1 && c2.value === 2, `${c1.value}/${c2.value}`);

  // ---- payment -----------------------------------------------------------
  const orderId = `order_${stamp}`;
  const address = `T${stamp}`;
  const derivationIndex = 9_000_000 + Math.floor(Math.random() * 900_000);
  const payment = await prisma.payment.create({
    data: {
      merchantId: merchant.id,
      orderId,
      currencyId: "USDT.TRC20",
      symbol: "USDT",
      network: "TRC20",
      decimals: 6,
      amount: "10.000000",
      address,
      derivationIndex,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  check(
    "payment.create (defaults + dates)",
    payment.status === "waiting" &&
      payment.amountReceived === "0" &&
      payment.confirmations === 0 &&
      payment.createdAt instanceof Date &&
      payment.updatedAt instanceof Date,
  );

  let dupDetected = false;
  try {
    await prisma.payment.create({
      data: {
        merchantId: merchant.id,
        orderId, // duplicate
        currencyId: "USDT.TRC20",
        symbol: "USDT",
        network: "TRC20",
        decimals: 6,
        amount: "5.000000",
        address: `T${stamp}b`,
        derivationIndex: derivationIndex + 1,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
  } catch (err) {
    dupDetected = isUniqueViolation(err);
  }
  check("payment.create duplicate order_id -> isUniqueViolation", dupDetected);

  const pFirst = await prisma.payment.findFirst({ where: { id: payment.id, merchantId: merchant.id } });
  check("payment.findFirst", pFirst?.id === payment.id);

  const pInclude = await prisma.payment.findUnique({
    where: { id: payment.id },
    include: { merchant: { select: { name: true } } },
  });
  check(
    "payment.findUnique (include merchant.select.name)",
    pInclude.merchant?.name === "Edge Test" && Object.keys(pInclude.merchant).length === 1,
  );

  check("payment.count", (await prisma.payment.count({ where: { merchantId: merchant.id } })) === 1);

  const pScalars = await prisma.payment.findMany({
    where: { merchantId: merchant.id },
    select: { currencyId: true, decimals: true, amountReceived: true },
  });
  check(
    "payment.findMany (scalar select only)",
    pScalars.length === 1 &&
      Object.keys(pScalars[0]).sort().join(",") === "amountReceived,currencyId,decimals",
  );

  // ---- sweeps ------------------------------------------------------------
  const now = Date.now();
  const sweepOld = await prisma.sweep.create({
    data: {
      merchantId: merchant.id,
      paymentId: payment.id,
      currencyId: "USDT.TRC20",
      chainKey: "tron",
      fromAddress: address,
      toAddress: "TDest",
      amount: "10",
      status: "sent",
      txid: "tx-old",
      createdAt: new Date(now - 5000), // explicit, so the order-by test is stable
    },
  });
  const sweepNew = await prisma.sweep.create({
    data: {
      merchantId: merchant.id,
      paymentId: payment.id,
      currencyId: "USDT.TRC20",
      chainKey: "tron",
      fromAddress: address,
      toAddress: "TDest",
      amount: "10",
      status: "confirmed",
      txid: "tx-new",
      createdAt: new Date(now),
    },
  });
  check(
    "sweep.create (updatedAt written)",
    sweepOld.updatedAt instanceof Date && sweepNew.createdAt.getTime() > sweepOld.createdAt.getTime(),
  );

  const withSweeps = await prisma.payment.findMany({
    where: { merchantId: merchant.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { sweeps: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  check(
    "payment.findMany (include sweeps take:1 per parent)",
    withSweeps.length === 1 &&
      withSweeps[0].sweeps.length === 1 &&
      withSweeps[0].sweeps[0].id === sweepNew.id,
    JSON.stringify(withSweeps[0]?.sweeps?.map((s: any) => s.id)),
  );

  const sweepUpd = await prisma.sweep.update({ where: { id: sweepOld.id }, data: { status: "failed", error: "x" } });
  check("sweep.update", sweepUpd.status === "failed" && sweepUpd.updatedAt instanceof Date);

  const active = await prisma.sweep.findFirst({
    where: { fromAddress: address, status: { in: ["pending", "sent", "confirmed"] } },
    select: { id: true },
  });
  check("sweep.findFirst ({ in: [...] })", active?.id === sweepNew.id);

  const sentList = await prisma.sweep.findMany({
    where: { status: "sent", txid: { not: null } },
    orderBy: { updatedAt: "asc" },
    take: 50,
  });
  check("sweep.findMany (txid not null)", Array.isArray(sentList));

  const sweepGroups = await prisma.sweep.groupBy({ by: ["status"], _count: { _all: true } });
  const confirmedGroup = sweepGroups.find((g: any) => g.status === "confirmed");
  check("sweep.groupBy (_count._all)", Boolean(confirmedGroup && confirmedGroup._count._all >= 1));

  // ---- sweep destination (compound unique upsert) ------------------------
  const dest1 = await prisma.sweepDestination.upsert({
    where: { merchantId_chainKey: { merchantId: merchant.id, chainKey: "tron" } },
    create: { merchantId: merchant.id, chainKey: "tron", address: "TDest1" },
    update: { address: "TDest1" },
  });
  check("sweepDestination.upsert (insert)", dest1.address === "TDest1" && typeof dest1.id === "string");

  const dest2 = await prisma.sweepDestination.upsert({
    where: { merchantId_chainKey: { merchantId: merchant.id, chainKey: "tron" } },
    create: { merchantId: merchant.id, chainKey: "tron", address: "TDest2" },
    update: { address: "TDest2" },
  });
  check(
    "sweepDestination.upsert (update keeps id)",
    dest2.id === dest1.id && dest2.address === "TDest2",
    `${dest1.id} vs ${dest2.id}`,
  );

  const destFind = await prisma.sweepDestination.findUnique({
    where: { merchantId_chainKey: { merchantId: merchant.id, chainKey: "tron" } },
    select: { address: true },
  });
  check("sweepDestination.findUnique (compound key)", destFind?.address === "TDest2");

  const destList = await prisma.sweepDestination.findMany({
    where: { merchantId: merchant.id },
    orderBy: { chainKey: "asc" },
  });
  check("sweepDestination.findMany", destList.length === 1 && destList[0].chainKey === "tron");

  const destDel = await prisma.sweepDestination.deleteMany({
    where: { merchantId: merchant.id, chainKey: "tron" },
  });
  check("sweepDestination.deleteMany (count)", destDel.count === 1);

  // ---- webhook delivery --------------------------------------------------
  const wd = await prisma.webhookDelivery.create({
    data: {
      merchantId: merchant.id,
      paymentId: payment.id,
      event: "payment.finished",
      url: "https://example.com/hook",
      payload: "{}",
    },
    select: { id: true },
  });
  check("webhookDelivery.create (select id, nothing else)", typeof wd.id === "string" && Object.keys(wd).length === 1);

  const wdFull = await prisma.webhookDelivery.findUnique({ where: { id: wd.id } });
  check(
    "webhookDelivery.findUnique (defaults)",
    wdFull.status === "pending" &&
      wdFull.attempts === 0 &&
      wdFull.maxAttempts === 8 &&
      wdFull.nextAttemptAt instanceof Date,
  );

  await prisma.webhookDelivery.update({
    where: { id: wd.id },
    data: { attempts: 1, status: "success", deliveredAt: new Date(), nextAttemptAt: new Date() },
  });
  const wd2 = await prisma.webhookDelivery.findUnique({ where: { id: wd.id } });
  check("webhookDelivery.update (multiple fields)", wd2.attempts === 1 && wd2.status === "success" && wd2.deliveredAt instanceof Date);

  check(
    "webhookDelivery.count",
    (await prisma.webhookDelivery.count({ where: { merchantId: merchant.id, status: "success" } })) === 1,
  );

  const due = await prisma.webhookDelivery.findMany({
    where: { status: "pending", nextAttemptAt: { lte: new Date() } },
    orderBy: { nextAttemptAt: "asc" },
    take: 5,
    select: { id: true },
  });
  check("webhookDelivery.findMany ({ lte: Date })", Array.isArray(due));

  // ---- updateMany / findUniqueOrThrow / _count ---------------------------
  const um = await prisma.merchant.updateMany({
    where: { id: merchant.id, webhookSecret: "" },
    data: { webhookSecret: "whsec_edge_test" },
  });
  check("merchant.updateMany (count)", um.count === 1);

  const thr = await prisma.merchant.findUniqueOrThrow({
    where: { id: merchant.id },
    select: { webhookSecret: true },
  });
  check("merchant.findUniqueOrThrow", thr.webhookSecret === "whsec_edge_test");

  const mList = await prisma.merchant.findMany({
    where: { id: merchant.id },
    take: 8,
    select: {
      id: true,
      email: true,
      name: true,
      createdAt: true,
      _count: { select: { payments: true, apiKeys: true } },
    },
  });
  check(
    "merchant.findMany (_count.select payments/apiKeys)",
    mList.length === 1 && mList[0]._count.payments === 1 && mList[0]._count.apiKeys === 1,
    JSON.stringify(mList[0]?._count),
  );
}

async function cleanup(): Promise<void> {
  try {
    if (merchantId) await prisma.merchant.deleteMany({ where: { id: merchantId } });
  } catch (err) {
    console.log(`  ! cleanup merchant failed: ${(err as Error).message}`);
  }
  try {
    await prisma.counter.deleteMany({ where: { key: counterKey } });
  } catch (err) {
    console.log(`  ! cleanup counter failed: ${(err as Error).message}`);
  }
}

async function run(): Promise<void> {
  try {
    await main();
  } catch (err) {
    failed++;
    console.log(`  ✗ UNCAUGHT — ${(err as Error).stack ?? (err as Error).message}`);
  } finally {
    await cleanup();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

void run();