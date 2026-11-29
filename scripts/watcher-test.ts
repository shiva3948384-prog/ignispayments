// End-to-end test for the on-chain watcher tick.
//
//   npx tsx scripts/watcher-test.ts
//
// Creates throwaway payments in the local DB whose deposit addresses point at
// real, funded wallets, then runs runWatcherTick() and asserts the resulting
// status transitions. Test rows are deleted afterwards.
//
// It proves: balance parsing, confirmation counting, txid capture, partial
// payments, expiry, and graceful failure — all against live chains.

import { prisma } from "../src/lib/db";
import { findCurrency } from "../src/lib/currencies";
import { deriveAddress } from "../src/lib/wallet";
import { runWatcherTick } from "../src/lib/watcher/tick";

const ORDER_PREFIX = "WATCHER_TEST_";
const FUNDED_TRC20 = "TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G"; // ~5461 USDT
const FUNDED_ERC20 = "0x28C6c06298d514Db089934071355E5743bf21d60"; // ~1.35M USDT
const FUNDED_BTC = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"; // ~57.7 BTC
const FUNDED_BCH = "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu"; // ~55.9 BCH
const FUNDED_DOGE = "D8AXXiGEZeZnMKTKnC9AWB3YUU4jfMAmYU"; // ~170M DOGE
const FUNDED_TON = "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N"; // ~1.59M TON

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

async function main(): Promise<void> {
  const merchant = await prisma.merchant.upsert({
    where: { email: "watcher-test@ignispayments.local" },
    update: {},
    create: { email: "watcher-test@ignispayments.local", passwordHash: "not-a-real-hash" },
  });

  await prisma.payment.deleteMany({ where: { orderId: { startsWith: ORDER_PREFIX } } });

  // Freshly derived, guaranteed-empty addresses for the expiry tests.
  const emptySol = deriveAddress(findCurrency("SOL")!, 99998).address;
  const emptyBch = deriveAddress(findCurrency("BCH")!, 99998).address;

  type Spec = {
    orderId: string;
    currencyId: string;
    amount: string;
    address: string;
    index: number;
    expiresAt?: Date;
  };

  const specs: Spec[] = [
    { orderId: `${ORDER_PREFIX}CONFIRMING`, currencyId: "USDT.TRC20", amount: "1", address: FUNDED_TRC20, index: -9001 },
    { orderId: `${ORDER_PREFIX}PARTIAL`, currencyId: "USDT.ERC20", amount: "999999999", address: FUNDED_ERC20, index: -9002 },
    { orderId: `${ORDER_PREFIX}BTC`, currencyId: "BTC", amount: "0.001", address: FUNDED_BTC, index: -9003 },
    { orderId: `${ORDER_PREFIX}BCH`, currencyId: "BCH", amount: "0.001", address: FUNDED_BCH, index: -9006 },
    { orderId: `${ORDER_PREFIX}DOGE`, currencyId: "DOGE", amount: "1000", address: FUNDED_DOGE, index: -9007 },
    { orderId: `${ORDER_PREFIX}TON`, currencyId: "TON", amount: "1", address: FUNDED_TON, index: -9008 },
    {
      orderId: `${ORDER_PREFIX}EXPIRED_SOL`,
      currencyId: "SOL",
      amount: "1",
      address: emptySol,
      index: -9004,
      expiresAt: new Date(Date.now() - 60_000),
    },
    {
      orderId: `${ORDER_PREFIX}EXPIRED_BCH`,
      currencyId: "BCH",
      amount: "1",
      address: emptyBch,
      index: -9009,
      expiresAt: new Date(Date.now() - 60_000),
    },
    // Invalid address -> the adapter throws; the tick must record an error and
    // leave the payment untouched rather than crashing.
    {
      orderId: `${ORDER_PREFIX}BAD_ADDRESS`,
      currencyId: "DOGE",
      amount: "1",
      address: "DThisIsNotAValidDogecoinAddress00000000000",
      index: -9010,
    },
  ];

  for (const s of specs) {
    const c = findCurrency(s.currencyId);
    if (!c) throw new Error(`unknown currency ${s.currencyId}`);
    await prisma.payment.create({
      data: {
        merchantId: merchant.id,
        orderId: s.orderId,
        currencyId: c.id,
        symbol: c.symbol,
        network: c.networkCode,
        decimals: c.decimals,
        amount: s.amount,
        address: s.address,
        derivationIndex: s.index,
        expiresAt: s.expiresAt ?? new Date(Date.now() + 3_600_000),
      },
    });
  }

  console.log("\nRunning watcher tick against live chains…");
  const summary = await runWatcherTick();
  console.log("Tick summary:", summary, "\n");

  const load = (orderId: string) => prisma.payment.findFirstOrThrow({ where: { orderId } });

  const confirming = await load(`${ORDER_PREFIX}CONFIRMING`);
  check(
    "TRC20 full amount -> confirming (minConf 19 not reached)",
    confirming.status === "confirming" && confirming.confirmations >= 1 && confirming.confirmations < 19,
    `status=${confirming.status} conf=${confirming.confirmations}`,
  );
  check("amountReceived recorded", Number(confirming.amountReceived) > 0, `received=${confirming.amountReceived}`);

  const partial = await load(`${ORDER_PREFIX}PARTIAL`);
  check("underpayment -> partially_paid", partial.status === "partially_paid", `status=${partial.status}`);

  const btc = await load(`${ORDER_PREFIX}BTC`);
  check("BTC detected", ["confirming", "finished"].includes(btc.status), `status=${btc.status}`);
  check("BTC txid captured from history", !!btc.txid, `txid=${btc.txid}`);
  check("BTC detectedHeight from mined block", (btc.detectedHeight ?? 0) > 0, `h=${btc.detectedHeight}`);

  const bch = await load(`${ORDER_PREFIX}BCH`);
  check("BCH detected (Chaingraph)", ["confirming", "finished"].includes(bch.status), `status=${bch.status}`);
  check("BCH amountReceived > 0", Number(bch.amountReceived) > 0, `received=${bch.amountReceived}`);

  const doge = await load(`${ORDER_PREFIX}DOGE`);
  check("DOGE detected (BlockCypher)", ["confirming", "finished"].includes(doge.status), `status=${doge.status}`);

  const ton = await load(`${ORDER_PREFIX}TON`);
  check("TON detected and finished (minConf 1)", ton.status === "finished", `status=${ton.status}`);

  const expSol = await load(`${ORDER_PREFIX}EXPIRED_SOL`);
  check("empty SOL + past TTL -> expired", expSol.status === "expired", `status=${expSol.status}`);

  const expBch = await load(`${ORDER_PREFIX}EXPIRED_BCH`);
  check("empty BCH + past TTL -> expired", expBch.status === "expired", `status=${expBch.status}`);

  const bad = await load(`${ORDER_PREFIX}BAD_ADDRESS`);
  check("invalid address -> error recorded, payment untouched", summary.errors >= 1 && bad.status === "waiting", `errors=${summary.errors} status=${bad.status}`);

  // Confirmation completion: pretend we detected the TRC20 payment long ago.
  await prisma.payment.update({
    where: { id: confirming.id },
    data: { detectedHeight: (confirming.detectedHeight ?? 0) - 1000 },
  });
  await runWatcherTick();
  const done = await load(`${ORDER_PREFIX}CONFIRMING`);
  check("enough depth -> finished", done.status === "finished", `status=${done.status} conf=${done.confirmations}`);

  await prisma.payment.deleteMany({ where: { orderId: { startsWith: ORDER_PREFIX } } });
  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.payment.deleteMany({ where: { orderId: { startsWith: ORDER_PREFIX } } }).catch(() => {});
  process.exit(1);
});
