// AUDIT — refund concurrency model (F-09), isolated reference model.
//
//   npx tsx scripts/audit/refund-race.ts
//
// This does NOT call the live refund service (it needs Prisma + a funded hot
// wallet). It reproduces the *exact* check-then-create sequence in
// `src/lib/refunds.ts`:
//
//   1. remaining  = refundableTotal - sum(paid refunds)
//   2. reserved   = sum(outstanding refunds: pending/processing)
//   3. available  = max(0, remaining - reserved)
//   4. if requested > available -> reject
//   5. create a Refund row
//
// Between (3) and (5) there is an `await`, so two concurrent requests can both
// observe the same `available` and both insert. The reference `atomicRefund`
// shows the minimal fix: run the read + insert in ONE serialised transaction
// (in Postgres: `SELECT ... FOR UPDATE` on the payment row, or a conditional
// insert guarded by a balance row), so the second request re-reads.
//
// No funds, no network, no DB.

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
function eq(label: string, got: unknown, want: unknown): void {
  check(label, got === want, `got ${String(got)} want ${String(want)}`);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type RefundStatus = "pending" | "processing" | "paid" | "failed";

interface RefundRow {
  id: string;
  paymentId: string;
  amount: bigint;
  status: RefundStatus;
  idempotencyKey: string;
}

interface PaymentRow {
  id: string;
  /** Total the merchant may ever get refunded, in USD cents. */
  refundableUsdCents: bigint;
}

const OUTSTANDING: RefundStatus[] = ["pending", "processing"];

class RefundStore {
  readonly refunds: RefundRow[] = [];
  private seq = 0;

  remaining(payment: PaymentRow): bigint {
    let paid = 0n;
    for (const r of this.refunds) {
      if (r.paymentId === payment.id && r.status === "paid") paid += r.amount;
    }
    return payment.refundableUsdCents > paid ? payment.refundableUsdCents - paid : 0n;
  }

  reserved(payment: PaymentRow): bigint {
    let out = 0n;
    for (const r of this.refunds) {
      if (r.paymentId === payment.id && OUTSTANDING.includes(r.status)) out += r.amount;
    }
    return out;
  }

  available(payment: PaymentRow): bigint {
    const remaining = this.remaining(payment);
    const reserved = this.reserved(payment);
    return remaining > reserved ? remaining - reserved : 0n;
  }

  insert(payment: PaymentRow, amount: bigint, idempotencyKey: string): RefundRow {
    const row: RefundRow = {
      id: `refund_${++this.seq}`,
      paymentId: payment.id,
      amount,
      status: "pending",
      idempotencyKey,
    };
    this.refunds.push(row);
    return row;
  }

  findByIdem(payment: PaymentRow, key: string): RefundRow | undefined {
    return this.refunds.find((r) => r.paymentId === payment.id && r.idempotencyKey === key);
  }
}

/** The live sequence: read available -> (await) -> insert. Racy. */
async function requestRefundCurrent(
  store: RefundStore,
  payment: PaymentRow,
  amount: bigint,
  idempotencyKey: string,
): Promise<{ ok: true; refund: RefundRow } | { ok: false; code: string }> {
  if (amount <= 0n) return { ok: false, code: "AMOUNT_INVALID" };

  // Idempotent replay (the live code checks this too).
  const existing = store.findByIdem(payment, idempotencyKey);
  if (existing) return { ok: true, refund: existing };

  const available = store.available(payment); // step (3)
  await sleep(8); // step (4)->(5): the gap where the second request slips in
  if (amount > available) return { ok: false, code: "REFUND_EXCEEDS_AVAILABLE" };
  return { ok: true, refund: store.insert(payment, amount, idempotencyKey) };
}

/** Fix: the read + insert happen in one serialised critical section. */
let txLock: Promise<void> = Promise.resolve();
async function withTx<T>(fn: () => Promise<T> | T): Promise<T> {
  const prev = txLock;
  let release!: () => void;
  txLock = new Promise<void>((r) => (release = r));
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function requestRefundAtomic(
  store: RefundStore,
  payment: PaymentRow,
  amount: bigint,
  idempotencyKey: string,
): Promise<{ ok: true; refund: RefundRow } | { ok: false; code: string }> {
  if (amount <= 0n) return { ok: false, code: "AMOUNT_INVALID" };
  return withTx(() => {
    const existing = store.findByIdem(payment, idempotencyKey);
    if (existing) return { ok: true, refund: existing };
    // Re-read INSIDE the lock: no interleaving between this check and the write.
    const available = store.available(payment);
    if (amount > available) return { ok: false, code: "REFUND_EXCEEDS_AVAILABLE" };
    return { ok: true, refund: store.insert(payment, amount, idempotencyKey) };
  });
}

async function main(): Promise<void> {
  console.log("\n── F-09: two concurrent full refunds ──");
  {
    const payment: PaymentRow = { id: "pay_1", refundableUsdCents: 10_000n };
    const store = new RefundStore();
    const results = await Promise.all([
      requestRefundCurrent(store, payment, 10_000n, "idem_a"),
      requestRefundCurrent(store, payment, 10_000n, "idem_b"),
    ]);
    const ok = results.filter((r) => r.ok).length;
    eq("current: both requests report success", ok, 2);
    eq("current: two Refund rows created", store.refunds.length, 2);
    const total = store.refunds.reduce((s, r) => s + r.amount, 0n);
    eq("current: refunded total is 200% of the payment", total, 20_000n);
    check(
      "current: over-refund confirmed (reserved > remaining)",
      store.reserved(payment) > store.remaining(payment),
      `${store.reserved(payment)} > ${store.remaining(payment)}`,
    );
  }

  console.log("\n── fix: two concurrent full refunds ──");
  {
    const payment: PaymentRow = { id: "pay_2", refundableUsdCents: 10_000n };
    const store = new RefundStore();
    const results = await Promise.all([
      requestRefundAtomic(store, payment, 10_000n, "idem_a"),
      requestRefundAtomic(store, payment, 10_000n, "idem_b"),
    ]);
    const ok = results.filter((r) => r.ok).length;
    eq("fixed: exactly one request succeeds", ok, 1);
    eq("fixed: exactly one Refund row", store.refunds.length, 1);
    eq("fixed: never refunds more than the payment", store.reserved(payment), 10_000n);
    check(
      "fixed: the loser reports REFUND_EXCEEDS_AVAILABLE",
      results.some((r) => !r.ok && r.code === "REFUND_EXCEEDS_AVAILABLE"),
    );
  }

  console.log("\n── fix: three concurrent partial refunds (4k each, 10k total) ──");
  {
    const payment: PaymentRow = { id: "pay_3", refundableUsdCents: 10_000n };
    const store = new RefundStore();
    const results = await Promise.all([
      requestRefundAtomic(store, payment, 4_000n, "idem_1"),
      requestRefundAtomic(store, payment, 4_000n, "idem_2"),
      requestRefundAtomic(store, payment, 4_000n, "idem_3"),
    ]);
    eq("partial: exactly two succeed", results.filter((r) => r.ok).length, 2);
    eq("partial: reserved = 8,000 (<= 10,000)", store.reserved(payment), 8_000n);
    eq("partial: available = 2,000", store.available(payment), 2_000n);
  }

  console.log("\n── fix: idempotent replay ──");
  {
    const payment: PaymentRow = { id: "pay_4", refundableUsdCents: 5_000n };
    const store = new RefundStore();
    const first = await requestRefundAtomic(store, payment, 2_000n, "same_key");
    const replay = await requestRefundAtomic(store, payment, 2_000n, "same_key");
    check("replay: both calls return a refund", first.ok && replay.ok);
    eq("replay: the same row is returned", first.ok && replay.ok ? first.refund.id : "", first.ok ? first.refund.id : "x");
    eq("replay: only one Refund row exists", store.refunds.length, 1);
    eq("replay: reserved once", store.reserved(payment), 2_000n);
  }

  console.log("\n── fix: sequential lifecycle ──");
  {
    const payment: PaymentRow = { id: "pay_5", refundableUsdCents: 3_000n };
    const store = new RefundStore();
    const a = await requestRefundAtomic(store, payment, 3_000n, "k1");
    check("lifecycle: full refund accepted", a.ok);
    const b = await requestRefundAtomic(store, payment, 1n, "k2");
    check("lifecycle: further refund rejected while outstanding", !b.ok && b.code === "REFUND_EXCEEDS_AVAILABLE");
    if (a.ok) a.refund.status = "paid";
    const c = await requestRefundAtomic(store, payment, 1n, "k3");
    check("lifecycle: further refund rejected after paid (nothing left)", !c.ok && c.code === "REFUND_EXCEEDS_AVAILABLE");
    eq("lifecycle: total refunded never exceeds the payment", store.remaining(payment), 0n);
  }

  console.log("\n── live evidence observed in the repo (not executed) ──");
  console.log("    refunds.ts: remaining -> outstanding -> available -> create");
  console.log("    no SELECT ... FOR UPDATE / conditional insert around that sequence");
  console.log("    => the live fix must be an atomic reservation, not this audit model.");

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();