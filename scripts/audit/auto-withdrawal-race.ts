// AUDIT — auto-withdrawal concurrency model (isolated reference model).
//
//   npx tsx scripts/audit/auto-withdrawal-race.ts
//
// This does NOT call the live payout module (it needs Prisma + RPC + a funded
// hot wallet). It reproduces the *exact read → broadcast → update sequence* of
// `src/lib/payout/index.ts` against an in-memory row and a fake broadcaster, and
// shows the defect and the minimal claim-first fix. No funds, no network, no DB.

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

type Status = "pending" | "processing" | "paid" | "rejected";

class Row {
  txid: string | null = null;
  constructor(public status: Status = "pending") {}
  async get(): Promise<{ status: Status; txid: string | null }> {
    return { status: this.status, txid: this.txid };
  }
  async update(patch: { status?: Status; txid?: string | null }): Promise<void> {
    Object.assign(this, patch);
  }
  /** Atomic compare-and-set: one conditional UPDATE in a real database. */
  async claim(from: Status, to: Status): Promise<boolean> {
    if (this.status !== from) return false;
    this.status = to;
    return true;
  }
}

function broadcaster(delayMs = 5): { broadcast: () => Promise<string>; calls: () => number } {
  let n = 0;
  return {
    calls: () => n,
    async broadcast() {
      n++;
      await sleep(delayMs);
      return `0xtx${n}`;
    },
  };
}

/** The live sequence: read status -> broadcast -> write paid. */
async function payCurrent(
  row: Row,
  broadcast: () => Promise<string>,
  opts: { failDbUpdate?: boolean } = {},
): Promise<{ paid: boolean }> {
  const w = await row.get();
  if (w.status !== "pending") return { paid: false };
  const txid = await broadcast(); // money leaves the hot wallet here
  if (opts.failDbUpdate) throw new Error("DB update failed after broadcast");
  await row.update({ status: "paid", txid });
  return { paid: true };
}

/** Claim-first: exactly one caller may transition pending -> processing. */
async function payFixed(
  row: Row,
  broadcast: () => Promise<string>,
  opts: { failDbUpdate?: boolean } = {},
): Promise<{ paid: boolean }> {
  if (!(await row.claim("pending", "processing"))) return { paid: false };
  const txid = await broadcast();
  if (opts.failDbUpdate) {
    // Broadcast already happened: NEVER reset to pending, or a retry would
    // double-pay. Leave `processing` for reconciliation/polling.
    throw new Error("DB update failed after broadcast");
  }
  await row.update({ status: "paid", txid });
  return { paid: true };
}

async function main(): Promise<void> {
  console.log("\n── live sequence: two concurrent instant withdrawals ──");
  {
    const row = new Row();
    const b = broadcaster(10);
    await Promise.all([payCurrent(row, b.broadcast), payCurrent(row, b.broadcast)]);
    eq("current: two broadcasts for one withdrawal row", b.calls(), 2);
    eq("current: row ends paid (both saw pending)", row.status, "paid");
  }

  console.log("\n── claim-first: two concurrent instant withdrawals ──");
  {
    const row = new Row();
    const b = broadcaster(10);
    const results = await Promise.all([
      payFixed(row, b.broadcast),
      payFixed(row, b.broadcast),
    ]);
    eq("fixed: exactly one broadcast", b.calls(), 1);
    eq("fixed: exactly one caller reports paid", results.filter((r) => r.paid).length, 1);
    eq("fixed: row ends paid", row.status, "paid");
  }

  console.log("\n── live sequence: broadcast succeeds, DB write fails ──");
  {
    const row = new Row();
    const b = broadcaster(0);
    let threw = false;
    try {
      await payCurrent(row, b.broadcast, { failDbUpdate: true });
    } catch {
      threw = true;
    }
    eq("current: first attempt broadcast once", b.calls(), 1);
    eq("current: row is still pending after the failed write", row.status, "pending");
    check("current: a retry will broadcast again (double-pay)", threw);
    await payCurrent(row, b.broadcast).catch(() => undefined);
    eq("current: retry broadcasts a second time", b.calls(), 2);
  }

  console.log("\n── claim-first: broadcast succeeds, DB write fails ──");
  {
    const row = new Row();
    const b = broadcaster(0);
    try {
      await payFixed(row, b.broadcast, { failDbUpdate: true });
    } catch {
      /* expected */
    }
    eq("fixed: first attempt broadcast once", b.calls(), 1);
    eq("fixed: row is processing, not payable again", row.status, "processing");
    const retry = await payFixed(row, b.broadcast);
    eq("fixed: retry cannot claim processing", retry.paid, false);
    eq("fixed: retry broadcasts zero extra times", b.calls(), 1);
  }

  console.log("\n── auto-payout tick: check-then-create race ──");
  {
    let pendingRows = 0;
    let payouts = 0;
    const tickCurrent = async () => {
      // findFirst(pending) -> none -> create -> pay (no unique constraint).
      const existing = pendingRows;
      await sleep(5);
      if (existing > 0) return;
      pendingRows++;
      payouts++;
    };
    await Promise.all([tickCurrent(), tickCurrent()]);
    eq("current: two ticks create two payouts for one balance", payouts, 2);

    // Fixed: a unique partial index (merchantId WHERE status IN pending/processing)
    // makes the second create fail.
    let claimed = false;
    let fixedPayouts = 0;
    const tickFixed = async () => {
      await sleep(1);
      if (claimed) return;
      claimed = true;
      fixedPayouts++;
    };
    await Promise.all([tickFixed(), tickFixed()]);
    eq("fixed: unique claim serialises the tick", fixedPayouts, 1);
  }

  console.log("\n── operator profit: two concurrent forwards ──");
  {
    const liability = 9_000n;

    // Two cron invocations call forwardOperatorProfit at once. Both read the same
    // balance, both compute the same surplus, both send it.
    let hotBalance = 10_000n;
    const forwardCurrent = async () => {
      const read = hotBalance;
      await sleep(5);
      const surplus = read - liability;
      if (surplus <= 0n) return 0n;
      hotBalance -= surplus;
      return surplus;
    };
    const [a, b] = await Promise.all([forwardCurrent(), forwardCurrent()]);
    eq("current: each forward sends the full surplus", a + b, 2_000n);
    eq("current: hot wallet now 8,000 vs 9,000 liability", hotBalance, 8_000n);
    check(
      "current: operator sent merchant money (shortfall 1,000)",
      hotBalance < liability,
      `${hotBalance} < ${liability}`,
    );

    // Fixed: one lock serialises the read + send; the second forward re-reads.
    let hot2 = 10_000n;
    let lock: Promise<void> = Promise.resolve();
    const withLock = async <T>(fn: () => Promise<T>): Promise<T> => {
      const prev = lock;
      let release!: () => void;
      lock = new Promise<void>((r) => (release = r));
      await prev;
      try {
        return await fn();
      } finally {
        release();
      }
    };
    const forwardFixed = () =>
      withLock(async () => {
        const surplus = hot2 - liability;
        if (surplus <= 0n) return 0n;
        hot2 -= surplus;
        return surplus;
      });
    const [c, d] = await Promise.all([forwardFixed(), forwardFixed()]);
    eq("fixed: only one surplus is ever sent", c + d, 1_000n);
    eq("fixed: hot wallet lands exactly on liability", hot2, 9_000n);
  }

  console.log("\n── claim-first: three concurrent requests ──");
  {
    const row = new Row();
    const b = broadcaster(8);
    const results = await Promise.all([
      payFixed(row, b.broadcast),
      payFixed(row, b.broadcast),
      payFixed(row, b.broadcast),
    ]);
    eq("fixed x3: exactly one broadcast", b.calls(), 1);
    eq("fixed x3: exactly one paid", results.filter((r) => r.paid).length, 1);
  }

  console.log("\n── auto-payout tick: many merchants at once ──");
  {
    // Each merchant has one pending row. A correct tick claims each merchant's
    // row atomically, so N concurrent ticks pay each merchant at most once.
    const rows = new Map<string, Status>(
      ["m1", "m2", "m3"].map((m) => [m, "pending" as Status]),
    );
    let broadcasts = 0;
    const tick = async (merchant: string) => {
      const row = rows.get(merchant)!;
      if (row !== "pending") return 0; // atomic claim in a real DB
      rows.set(merchant, "processing");
      await sleep(4);
      broadcasts++;
      rows.set(merchant, "paid");
      return 1;
    };
    const tasks = ["m1", "m2", "m3", "m1", "m2", "m3"].map((m) => tick(m));
    const paid = (await Promise.all(tasks)).reduce<number>((s, v) => s + v, 0);
    eq("multi-merchant: one payout per merchant", paid, 3);
    eq("multi-merchant: exactly three broadcasts", broadcasts, 3);
  }

  console.log("\n── restart/recovery: stuck in processing ──");
  {
    // Process crashes AFTER broadcast but before the row is marked paid. On
    // restart the row is `processing`; a claim-first retry must reconcile, not
    // re-broadcast.
    const row = new Row();
    const b = broadcaster(0);
    try {
      await payFixed(row, b.broadcast, { failDbUpdate: true });
    } catch {
      /* simulated crash after broadcast */
    }
    eq("restart: row persisted as processing", row.status, "processing");
    const retry = await payFixed(row, b.broadcast);
    eq("restart: retry cannot re-claim", retry.paid, false);
    eq("restart: no second broadcast", b.calls(), 1);
    // Reconciliation observes the existing tx and marks it paid, exactly once.
    await row.update({ status: "paid" });
    eq("restart: reconciled to paid", row.status, "paid");
  }

  console.log("\n── db outage: claim fails before broadcast ──");
  {
    let broadcasts = 0;
    const row = new Row();
    const originalClaim = row.claim.bind(row);
    row.claim = async () => {
      throw new Error("DB unavailable");
    };
    let threw = false;
    try {
      await payFixed(row, async () => {
        broadcasts++;
        return "0x";
      });
    } catch {
      threw = true;
    }
    check("db outage: claim error surfaces", threw);
    eq("db outage: nothing broadcast", broadcasts, 0);
    eq("db outage: row untouched", row.status, "pending");
    void originalClaim;
  }

  console.log("\n── live controls observed in the repo (evidence, not a test) ──");
  console.log("    wrangler.jsonc: AUTO_PAYOUT_ENABLED=true, SWAP_ENABLED=true");
  console.log("    settlement.ts: COMMISSION_BPS=500 (5%), ZERO_COMMISSION_EMAILS allowlist");
  console.log("    payout/index.ts: payWithdrawalNow / runPayoutTick / forwardOperatorProfit");
  console.log("    => disabling these is a release gate, NOT applied by this audit.");

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();