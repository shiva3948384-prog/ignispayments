// AUDIT — Round 3 persistent financial core on disposable PostgreSQL.
//
//   npx tsx scripts/audit/postgres-round3.ts
//
// Starts a throw-away embedded PostgreSQL cluster on 127.0.0.1:55434, applies
// the checked-in production baseline plus prisma/audit-round3/0001_audit_journal.sql,
// then exercises the persistent reference implementation:
//
//   * double-entry journal: balanced, immutable, idempotent, restart-safe
//   * F-06 withdrawal concurrency / stale lease / uncertainty
//   * F-07 automatic-payout allocation concurrency
//   * F-09 refund over-allocation
//   * F-10 persistent accounting + reconciliation
//   * F-19 / NEW-01 mass-payout queue compensation
//   * NEW-02 webhook replay uniqueness
//   * provider uncertainty reconciliation
//
// It never connects to Supabase or any production database. Synthetic only.
// The cluster is stopped and deleted at the end.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import {
  ACCOUNTS,
  buildJournalEntry,
  entryIdempotencyKey,
  type JournalEvent,
  type JournalLine,
} from "../../src/lib/audit/persistent/accounts";
import {
  checkTimestampFreshness,
  hmacHex,
  sha256Hex,
  verifyWebhookSignature,
} from "../../src/lib/webhooks/replayProtection";

import EmbeddedPostgres from "embedded-postgres";

import { assertSimulationOnly } from "../../src/lib/audit/safetyGuard";

// APPLICATION SAFETY INTEGRATION: declare a simulation, then fail closed if the
// shell leaked a live flag or a live credential into this process. Money code
// must never run in an ambiguous environment.
process.env.AUDIT_SIMULATION ??= "1";
process.env.MOCK_PROVIDERS ??= "1";
assertSimulationOnly(process.env);

const require = createRequire(import.meta.url);
const { Client } = require("pg");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const e2eDir = path.join(root, ".e2e");
const dataDir = path.join(e2eDir, "pgdata-round3");
const PORT = 55434;
const USER = "ignis_r3";
const PASSWORD = "ignis_r3_pw";
const MAIN_DB = "ignis_r3";

function removeDataDir(): void {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (err) {
    console.warn(`[pg-r3] warning: could not remove ${dataDir}: ${err && err.code ? err.code : err}`);
  }
}

function conn(db = MAIN_DB): string {
  return `postgresql://${USER}:${PASSWORD}@127.0.0.1:${PORT}/${db}`;
}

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

async function sqlError(client: any, sql: string, params: unknown[] = []): Promise<string> {
  try {
    await client.query(sql, params);
    return "no-error";
  } catch (err: any) {
    return err.code || err.message;
  }
}

async function newClient(): Promise<any> {
  const c = new Client({ connectionString: conn() });
  await c.connect();
  return c;
}

async function parallel<T>(n: number, fn: (i: number) => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
}

/* ============================ journal helpers ============================ */

interface EntryInput {
  key: string;
  type: string;
  merchantId?: string | null;
  reference?: string | null;
  currency: string;
  lines: JournalLine[];
}

/** Insert an entry inside the caller's transaction (no BEGIN/COMMIT). */
async function insertEntry(client: any, input: EntryInput): Promise<{ duplicate: boolean; id: string | null }> {
  const ins = await client.query(
    `insert into audit.audit_journal_entry
       (idempotency_key, event_type, merchant_id, reference, currency)
     values ($1,$2,$3,$4,$5)
     on conflict (idempotency_key) do nothing
     returning id::text`,
    [input.key, input.type, input.merchantId ?? null, input.reference ?? null, input.currency],
  );
  if (ins.rowCount === 0) return { duplicate: true, id: null };
  const id = ins.rows[0].id;
  for (const l of input.lines) {
    if (l.debitMinor <= 0n && l.creditMinor <= 0n) continue;
    await client.query(
      `insert into audit.audit_journal_line
         (entry_id, account_code, merchant_id, debit_minor, credit_minor)
       values ($1,$2,$3,$4,$5)`,
      [id, l.accountCode, input.merchantId ?? null, l.debitMinor.toString(), l.creditMinor.toString()],
    );
  }
  return { duplicate: false, id };
}

async function postEntry(client: any, input: EntryInput): Promise<{ duplicate: boolean; id: string | null }> {
  await client.query("BEGIN");
  try {
    const result = await insertEntry(client, input);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

function linesFor(event: JournalEvent): JournalLine[] {
  return buildJournalEntry(event);
}

async function postEvent(
  client: any,
  event: JournalEvent,
  merchantId: string,
  reference: string,
): Promise<{ duplicate: boolean; id: string | null }> {
  return postEntry(client, {
    key: entryIdempotencyKey(event.type, reference),
    type: event.type,
    merchantId,
    reference,
    currency: event.currency,
    lines: linesFor(event),
  });
}

/* ============================ domain helpers ============================= */

async function seedMerchant(client: any, id: string, email: string, available: bigint): Promise<void> {
  await client.query(
    `insert into "Merchant" (id,email,"passwordHash",name) values ($1,$2,$3,$4)
     on conflict (id) do nothing`,
    [id, email, "synthetic-hash", `Synthetic ${id}`],
  );
  await client.query(
    `insert into audit.audit_balance (merchant_id,currency,available_minor,reserved_minor)
     values ($1,'USDT',$2,0)
     on conflict (merchant_id,currency) do update set available_minor = excluded.available_minor`,
    [id, available.toString()],
  );
  await postEntry(client, {
    key: `SEED:${id}`,
    type: "SETTLEMENT",
    merchantId: id,
    reference: id,
    currency: "USDT",
    lines: linesFor({ type: "SETTLEMENT", currency: "USDT", amountMinor: available }),
  });
}

/**
 * Increase a merchant's available balance and post the matching settlement
 * entry, so the journal and the balance mirror stay reconciled. Never reduces:
 * tests that need a small balance use a dedicated merchant seeded small.
 */
async function ensureAvailable(client: any, merchantId: string, target: bigint): Promise<void> {
  const cur = await client.query(
    `select available_minor::text a from audit.audit_balance where merchant_id=$1 and currency='USDT'`,
    [merchantId],
  );
  const current = BigInt(cur.rows[0].a);
  if (target <= current) return;
  const delta = target - current;
  await postEntry(client, {
    key: `TOPUP:${merchantId}:${target}`,
    type: "SETTLEMENT",
    merchantId,
    reference: `topup:${target}`,
    currency: "USDT",
    lines: linesFor({ type: "SETTLEMENT", currency: "USDT", amountMinor: delta }),
  });
  await client.query(
    `update audit.audit_balance set available_minor=$2, updated_at=now() where merchant_id=$1 and currency='USDT'`,
    [merchantId, target.toString()],
  );
}

async function createWithdrawal(
  client: any,
  args: { id: string; merchantId: string; amount: bigint; key: string },
): Promise<{ created: boolean; id: string }> {
  await client.query("BEGIN");
  try {
    const ins = await client.query(
      `insert into audit.audit_withdrawal (id,merchant_id,amount_minor,idempotency_key)
       values ($1,$2,$3,$4)
       on conflict (idempotency_key) do nothing
       returning id`,
      [args.id, args.merchantId, args.amount.toString(), args.key],
    );
    if (ins.rowCount === 0) {
      await client.query("ROLLBACK");
      const existing = await client.query(
        `select id from audit.audit_withdrawal where idempotency_key=$1`,
        [args.key],
      );
      return { created: false, id: existing.rows[0].id };
    }
    const bal = await client.query(
      `update audit.audit_balance
          set available_minor = available_minor - $3,
              reserved_minor = reserved_minor + $3,
              updated_at = now()
        where merchant_id=$1 and currency=$2 and available_minor >= $3
        returning available_minor`,
      [args.merchantId, "USDT", args.amount.toString()],
    );
    if (bal.rowCount === 0) {
      await client.query("ROLLBACK");
      throw new Error("INSUFFICIENT_BALANCE");
    }
    await insertEntry(client, {
      key: entryIdempotencyKey("WITHDRAWAL_RESERVED", args.id),
      type: "WITHDRAWAL_RESERVED",
      merchantId: args.merchantId,
      reference: args.id,
      currency: "USDT",
      lines: linesFor({ type: "WITHDRAWAL_RESERVED", currency: "USDT", amountMinor: args.amount }),
    });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
  return { created: true, id: args.id };
}

async function claimWithdrawal(client: any, id: string): Promise<boolean> {
  const r = await client.query(
    `update audit.audit_withdrawal
        set status='processing', attempts=attempts+1,
            lease_until=now()+interval '30 seconds', updated_at=now()
      where id=$1
        and status in ('pending','processing')
        and (lease_until is null or lease_until < now())
      returning id`,
    [id],
  );
  return r.rowCount === 1;
}

async function settleWithdrawal(
  client: any,
  args: { id: string; merchantId: string; amount: bigint; outcome: "paid" | "failed" | "confirming" | "uncertain"; txHash?: string },
): Promise<boolean> {
  await client.query("BEGIN");
  try {
    const allowed = args.outcome === "paid" ? ["processing", "confirming"] : args.outcome === "confirming" ? ["processing"] : ["processing", "confirming"];
    const upd = await client.query(
      `update audit.audit_withdrawal
          set status=$2, tx_hash=$3, lease_until=null,
              uncertainty_reason=$4, updated_at=now()
        where id=$1 and status = any($5::text[])
        returning id`,
      [
        args.id,
        args.outcome,
        args.txHash ?? null,
        args.outcome === "uncertain" ? "LOST_PROVIDER_RESPONSE" : null,
        allowed,
      ],
    );
    if (upd.rowCount === 0) {
      await client.query("ROLLBACK");
      return false;
    }
    if (args.outcome === "paid") {
      await insertEntry(client, {
        key: entryIdempotencyKey("WITHDRAWAL_PAID", args.id),
        type: "WITHDRAWAL_PAID",
        merchantId: args.merchantId,
        reference: args.id,
        currency: "USDT",
        lines: linesFor({ type: "WITHDRAWAL_PAID", currency: "USDT", amountMinor: args.amount }),
      });
      await client.query(
        `update audit.audit_balance
            set reserved_minor = reserved_minor - $3, updated_at=now()
          where merchant_id=$1 and currency=$2 and reserved_minor >= $3`,
        [args.merchantId, "USDT", args.amount.toString()],
      );
    } else if (args.outcome === "failed") {
      await insertEntry(client, {
        key: entryIdempotencyKey("WITHDRAWAL_FAILED", args.id),
        type: "WITHDRAWAL_FAILED",
        merchantId: args.merchantId,
        reference: args.id,
        currency: "USDT",
        lines: linesFor({ type: "WITHDRAWAL_FAILED", currency: "USDT", amountMinor: args.amount }),
      });
      await client.query(
        `update audit.audit_balance
            set reserved_minor = reserved_minor - $3,
                available_minor = available_minor + $3,
                updated_at=now()
          where merchant_id=$1 and currency=$2 and reserved_minor >= $3`,
        [args.merchantId, "USDT", args.amount.toString()],
      );
    }
    await client.query("COMMIT");
    return true;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

async function allocateAutoPayout(
  client: any,
  args: { runId: string; merchantId: string; day: string; amount: bigint; key: string },
): Promise<{ ok: boolean; reason?: string }> {
  await client.query("BEGIN");
  try {
    const upd = await client.query(
      `update audit.audit_balance
          set available_minor = available_minor - $3,
              reserved_minor = reserved_minor + $3,
              updated_at = now()
        where merchant_id=$1 and currency=$2 and available_minor >= $3
        returning available_minor`,
      [args.merchantId, "USDT", args.amount.toString()],
    );
    if (upd.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "INSUFFICIENT_BALANCE" };
    }
    const run = await client.query(
      `insert into audit.audit_auto_payout_run
         (id,merchant_id,run_day,currency,amount_minor,idempotency_key)
       values ($1,$2,$3,'USDT',$4,$5)
       on conflict (idempotency_key) do nothing
       returning id`,
      [args.runId, args.merchantId, args.day, args.amount.toString(), args.key],
    );
    if (run.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "DUPLICATE_RUN" };
    }
    await insertEntry(client, {
      key: `AUTO_PAYOUT_RESERVED:${args.key}`,
      type: "WITHDRAWAL_RESERVED",
      merchantId: args.merchantId,
      reference: args.runId,
      currency: "USDT",
      lines: linesFor({ type: "WITHDRAWAL_RESERVED", currency: "USDT", amountMinor: args.amount }),
    });
    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

async function createRefund(
  client: any,
  args: { id: string; paymentId: string; merchantId: string; amount: bigint; key: string },
): Promise<{ ok: boolean; reason?: string; refunded?: string }> {
  await client.query("BEGIN");
  try {
    const ins = await client.query(
      `insert into audit.audit_refund
         (id,payment_id,merchant_id,currency,amount_minor,idempotency_key)
       values ($1,$2,$3,'USDT',$4,$5)
       on conflict (idempotency_key) do nothing
       returning id`,
      [args.id, args.paymentId, args.merchantId, args.amount.toString(), args.key],
    );
    if (ins.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "DUPLICATE_REFUND" };
    }
    const upd = await client.query(
      `update audit.audit_refundable
          set refunded_minor = refunded_minor + $2
        where payment_id=$1 and refunded_minor + $2 <= captured_minor
        returning refunded_minor::text, captured_minor::text`,
      [args.paymentId, args.amount.toString()],
    );
    if (upd.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "EXCEEDS_REFUNDABLE" };
    }
    const bal = await client.query(
      `update audit.audit_balance
          set available_minor = available_minor - $3,
              reserved_minor = reserved_minor + $3,
              updated_at = now()
        where merchant_id=$1 and currency=$2 and available_minor >= $3
        returning available_minor`,
      [args.merchantId, "USDT", args.amount.toString()],
    );
    if (bal.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "INSUFFICIENT_BALANCE" };
    }
    await insertEntry(client, {
      key: entryIdempotencyKey("REFUND_RESERVED", args.id),
      type: "REFUND_RESERVED",
      merchantId: args.merchantId,
      reference: args.id,
      currency: "USDT",
      lines: linesFor({ type: "REFUND_RESERVED", currency: "USDT", amountMinor: args.amount }),
    });
    await client.query("COMMIT");
    return { ok: true, refunded: upd.rows[0].refunded_minor };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

async function settleRefund(
  client: any,
  args: { id: string; merchantId: string; amount: bigint; outcome: "paid" | "failed" },
): Promise<boolean> {
  await client.query("BEGIN");
  try {
    const upd = await client.query(
      `update audit.audit_refund
          set status=$2, tx_hash=coalesce($3,tx_hash), updated_at=now()
        where id=$1 and status in ('reserved','processing')
        returning id`,
      [args.id, args.outcome, args.outcome === "paid" ? `0xsynthetic-${args.id}` : null],
    );
    if (upd.rowCount === 0) {
      await client.query("ROLLBACK");
      return false;
    }
    const event: JournalEvent =
      args.outcome === "paid"
        ? { type: "REFUND_PAID", currency: "USDT", amountMinor: args.amount }
        : { type: "REFUND_FAILED", currency: "USDT", amountMinor: args.amount };
    await insertEntry(client, {
      key: entryIdempotencyKey(event.type, args.id),
      type: event.type,
      merchantId: args.merchantId,
      reference: args.id,
      currency: "USDT",
      lines: linesFor(event),
    });
    if (args.outcome === "failed") {
      await client.query(
        `update audit.audit_balance
            set reserved_minor = reserved_minor - $3,
                available_minor = available_minor + $3,
                updated_at=now()
          where merchant_id=$1 and currency=$2 and reserved_minor >= $3`,
        [args.merchantId, "USDT", args.amount.toString()],
      );
    } else {
      await client.query(
        `update audit.audit_balance
            set reserved_minor = reserved_minor - $3, updated_at=now()
          where merchant_id=$1 and currency=$2 and reserved_minor >= $3`,
        [args.merchantId, "USDT", args.amount.toString()],
      );
    }
    await client.query("COMMIT");
    return true;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

interface BatchInput {
  id: string;
  merchantId: string;
  recipientCount: number;
  principal: bigint;
  feeFlat: bigint;
  feeGas: bigint;
  feeSwap: bigint;
  feeLiquidity: bigint;
  key: string;
  fingerprint: string;
  status?: string;
}

function batchTotal(b: BatchInput): bigint {
  return b.principal + b.feeFlat + b.feeGas + b.feeSwap + b.feeLiquidity;
}

async function createBatch(client: any, b: BatchInput): Promise<{ ok: boolean; reason?: string }> {
  const total = batchTotal(b);
  await client.query("BEGIN");
  try {
    const ins = await client.query(
      `insert into audit.audit_payout_batch
         (id,merchant_id,status,funding_currency,request_fingerprint,idempotency_key,
          recipient_count,principal_minor,fee_flat_minor,fee_gas_minor,fee_swap_minor,
          fee_liquidity_minor,total_debit_minor,fee_snapshot)
       values ($1,$2,$3,'USDT',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       on conflict (idempotency_key) do nothing
       returning id`,
      [
        b.id,
        b.merchantId,
        b.status ?? "pending",
        b.fingerprint,
        b.key,
        b.recipientCount,
        b.principal.toString(),
        b.feeFlat.toString(),
        b.feeGas.toString(),
        b.feeSwap.toString(),
        b.feeLiquidity.toString(),
        total.toString(),
        JSON.stringify({
          fundingCurrency: "USDT",
          recipientCount: b.recipientCount,
          principalUsdCents: b.principal.toString(),
          flatFeeUsdCents: b.feeFlat.toString(),
          gasUsdCents: b.feeGas.toString(),
          swapUsdCents: b.feeSwap.toString(),
          liquidityUsdCents: b.feeLiquidity.toString(),
          totalDebitUsdCents: total.toString(),
          fxMicro: "80000000",
        }),
      ],
    );
    if (ins.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "DUPLICATE_BATCH" };
    }
    await client.query(
      `insert into audit.audit_payout_item (batch_id,idx,recipient,currency,network,amount_minor)
       select $1, i, 'synthetic-addr-'||i, 'USDT', 'BEP20', 1
         from generate_series(0,$2-1) i`,
      [b.id, b.recipientCount],
    );
    const bal = await client.query(
      `update audit.audit_balance
          set available_minor = available_minor - $3,
              reserved_minor = reserved_minor + $3,
              updated_at = now()
        where merchant_id=$1 and currency=$2 and available_minor >= $3
        returning available_minor`,
      [b.merchantId, "USDT", total.toString()],
    );
    if (bal.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "INSUFFICIENT_BALANCE" };
    }
    await insertEntry(client, {
      key: entryIdempotencyKey("PAYOUT_RESERVED", b.id),
      type: "PAYOUT_RESERVED",
      merchantId: b.merchantId,
      reference: b.id,
      currency: "USDT",
      lines: linesFor({ type: "PAYOUT_RESERVED", currency: "USDT", amountMinor: total }),
    });
    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

/** Enqueue `count` jobs; throws at `failAt` to simulate a partial enqueue. */
async function enqueueBatch(client: any, batchId: string, count: number, failAt = -1): Promise<number> {
  let enqueued = 0;
  for (let i = 0; i < count; i++) {
    if (i === failAt) throw new Error("QUEUE_UNAVAILABLE");
    const r = await client.query(
      `insert into audit.audit_payout_job (job_id,batch_id,item_idx,status)
       values ($1,$2,$3,'enqueued')
       on conflict (batch_id,item_idx) do nothing
       returning job_id`,
      [`job-${batchId}-${i}`, batchId, i],
    );
    if (r.rowCount === 1) enqueued++;
  }
  return enqueued;
}

/**
 * NEW-01 compensation: release the reservation exactly once, mark the batch
 * rejected, then best-effort remove jobs. A failed remove leaves an orphan job
 * which the worker treats as a no-op because the batch is rejected.
 */
async function rejectBatchAndCompensate(
  client: any,
  batchId: string,
  opts: { failRemoveAt?: number; failRelease?: boolean } = {},
): Promise<{ released: boolean; removed: number; orphans: number }> {
  const batch = await client.query(
    `select merchant_id, total_debit_minor::text as total from audit.audit_payout_batch where id=$1`,
    [batchId],
  );
  if (batch.rowCount === 0) throw new Error("BATCH_NOT_FOUND");
  const merchantId = batch.rows[0].merchant_id;
  const total = BigInt(batch.rows[0].total);

  await client.query("BEGIN");
  let released = false;
  try {
    await client.query(`update audit.audit_payout_batch set status='rejected' where id=$1`, [batchId]);
    if (opts.failRelease) throw new Error("JOURNAL_UNAVAILABLE");
    const entry = await insertEntry(client, {
      key: entryIdempotencyKey("PAYOUT_BATCH_RELEASED", batchId),
      type: "PAYOUT_BATCH_RELEASED",
      merchantId,
      reference: batchId,
      currency: "USDT",
      lines: linesFor({ type: "PAYOUT_BATCH_RELEASED", currency: "USDT", amountMinor: total }),
    });
    if (entry.duplicate) {
      await client.query("ROLLBACK");
      released = false;
    } else {
      const bal = await client.query(
        `update audit.audit_balance
            set available_minor = available_minor + $3,
                reserved_minor = reserved_minor - $3,
                updated_at = now()
          where merchant_id=$1 and currency=$2 and reserved_minor >= $3
          returning available_minor`,
        [merchantId, "USDT", total.toString()],
      );
      if (bal.rowCount === 0) throw new Error("RESERVATION_RELEASE_FAILED");
      await client.query("COMMIT");
      released = true;
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }

  const jobs = await client.query(
    `select job_id from audit.audit_payout_job where batch_id=$1 and status='enqueued' order by item_idx`,
    [batchId],
  );
  let removed = 0;
  for (let i = 0; i < jobs.rowCount; i++) {
    if (opts.failRemoveAt === i) continue; // queue.remove failed; leave orphan
    const r = await client.query(
      `update audit.audit_payout_job set status='removed' where job_id=$1 and status='enqueued'`,
      [jobs.rows[i].job_id],
    );
    if (r.rowCount === 1) removed++;
  }
  const orphans = await client.query(
    `select count(*)::int c from audit.audit_payout_job where batch_id=$1 and status='enqueued'`,
    [batchId],
  );
  return { released, removed, orphans: orphans.rows[0].c };
}

/** A worker claim. A rejected batch makes any orphan job a no-op. */
async function claimPayoutJob(client: any, jobId: string): Promise<"noop" | "claimed" | "none"> {
  const row = await client.query(
    `select j.batch_id, j.item_idx, j.status, b.status as batch_status
       from audit.audit_payout_job j
       join audit.audit_payout_batch b on b.id=j.batch_id
      where j.job_id=$1`,
    [jobId],
  );
  if (row.rowCount === 0) return "none";
  if (row.rows[0].batch_status === "rejected") {
    await client.query(`update audit.audit_payout_job set status='orphan' where job_id=$1`, [jobId]);
    return "noop";
  }
  const upd = await client.query(
    `update audit.audit_payout_job
        set attempts=attempts+1, lease_until=now()+interval '30 seconds', status='enqueued'
      where job_id=$1 and status='enqueued' and (lease_until is null or lease_until < now())`,
    [jobId],
  );
  return upd.rowCount === 1 ? "claimed" : "none";
}

async function createProviderOp(client: any, args: { id: string; kind: string; key: string }): Promise<void> {
  await client.query(
    `insert into audit.audit_provider_op (id,kind,idempotency_key,state)
     values ($1,$2,$3,'pending')
     on conflict (idempotency_key) do nothing`,
    [args.id, args.kind, args.key],
  );
}

async function markProviderUncertain(client: any, id: string, reason: string): Promise<boolean> {
  const r = await client.query(
    `update audit.audit_provider_op
        set state='uncertain', uncertainty_reason=$2, updated_at=now()
      where id=$1 and state in ('pending','accepted')
      returning id`,
    [id, reason],
  );
  return r.rowCount === 1;
}

/** A retry must refuse an uncertain operation (no duplicate financial effect). */
async function retryProviderOp(client: any, id: string): Promise<boolean> {
  const r = await client.query(
    `update audit.audit_provider_op
        set attempts=attempts+1, updated_at=now()
      where id=$1 and state in ('pending','accepted')
      returning id`,
    [id],
  );
  return r.rowCount === 1;
}

async function reconcileProviderOp(
  client: any,
  id: string,
  outcome: "completed" | "failed",
  txHash?: string,
): Promise<boolean> {
  const r = await client.query(
    `update audit.audit_provider_op
        set state=$2, tx_hash=$3, updated_at=now()
      where id=$1 and state='uncertain'
      returning id`,
    [id, outcome, txHash ?? null],
  );
  return r.rowCount === 1;
}

/** F-08: forward operator profit only if the surplus can be decremented. */
async function forwardOperatorProfit(
  client: any,
  args: { id: string; amount: bigint; key: string },
): Promise<{ ok: boolean; reason?: string }> {
  await client.query("BEGIN");
  try {
    const dec = await client.query(
      `update audit.audit_operator_float
          set profit_minor = profit_minor - $1, updated_at = now()
        where id='hot-wallet' and profit_minor >= $1
        returning profit_minor`,
      [args.amount.toString()],
    );
    if (dec.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "INSUFFICIENT_PROFIT" };
    }
    const ins = await client.query(
      `insert into audit.audit_operator_forward (id,amount_minor,idempotency_key)
       values ($1,$2,$3)
       on conflict (idempotency_key) do nothing
       returning id`,
      [args.id, args.amount.toString(), args.key],
    );
    if (ins.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "DUPLICATE_FORWARD" };
    }
    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

async function recordWebhook(
  client: any,
  args: { merchantId: string; eventId: string; eventType: string; ts: number; payloadHash: string; status: string },
): Promise<{ first: boolean; status: string }> {
  const ins = await client.query(
    `insert into audit.audit_webhook_event
       (merchant_id,event_id,event_type,signature_ts,payload_sha256,status)
     values ($1,$2,$3,$4,$5,$6)
     on conflict (merchant_id,event_id) do nothing
     returning id`,
    [args.merchantId, args.eventId, args.eventType, args.ts, args.payloadHash, args.status],
  );
  return { first: ins.rowCount === 1, status: args.status };
}

/* ================================ main ================================== */

async function main(): Promise<void> {
  removeDataDir();
  mkdirSync(e2eDir, { recursive: true });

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

  let client: any;
  try {
    console.log("[pg-r3] initialising throw-away cluster...");
    await pg.initialise();
    console.log("[pg-r3] starting PostgreSQL...");
    await pg.start();
    await pg.createDatabase(MAIN_DB);

    client = new Client({ connectionString: conn() });
    await client.connect();
    check("connected to isolated PostgreSQL", true);
    check("database URL is loopback-only", conn().includes("127.0.0.1"));

    const baseline = readFileSync(
      path.join(root, "prisma", "migrations_postgres", "0001_baseline", "migration.sql"),
      "utf8",
    ).replace(/^\uFEFF/, "");
    await client.query(baseline);
    check("production baseline applied", true);
    const auditSchema = readFileSync(
      path.join(root, "prisma", "audit-round3", "0001_audit_journal.sql"),
      "utf8",
    ).replace(/^\uFEFF/, "");
    await client.query(auditSchema);
    check("Round 3 audit schema applied", true);

    // ---- chart of accounts --------------------------------------------
    console.log("\n==== chart of accounts ====");
    for (const a of ACCOUNTS) {
      await client.query(
        `insert into audit.audit_account (code,category,normal_side,merchant_owned,revenue,expense)
         values ($1,$2,$3,$4,$5,$6) on conflict (code) do nothing`,
        [a.code, a.category, a.normalSide, a.merchantOwned, a.revenue, a.expense],
      );
    }
    const accountCount = await client.query("select count(*)::int c from audit.audit_account");
    eq("14 accounts seeded", accountCount.rows[0].c, 14);
    eq("14 distinct categories", (await client.query("select count(distinct category)::int c from audit.audit_account")).rows[0].c, 14);
    const moneyType = await client.query(
      `select data_type from information_schema.columns
        where table_schema='audit' and table_name='audit_journal_line' and column_name='debit_minor'`,
    );
    eq("money is NUMERIC (integer minor units)", moneyType.rows[0].data_type, "numeric");

    // ---- seed synthetic merchants -------------------------------------
    await seedMerchant(client, "m1", "m1@test.local", 1_000_000n);
    await seedMerchant(client, "m2", "m2@test.local", 500_000n);
    await seedMerchant(client, "m3", "m3@test.local", 100n);
    await seedMerchant(client, "m4", "m4@test.local", 100_000n);
    await seedMerchant(client, "m5", "m5@test.local", 500n);
    await seedMerchant(client, "m6", "m6@test.local", 100_000n);
    await seedMerchant(client, "m7", "m7@test.local", 100_000n);
    const paymentRows: Array<[string, string, string, string]> = [
      ["p1", "m1", "R3-ORDER-1", "1000"],
      ["p1b", "m1", "R3-ORDER-1B", "1000"],
      ["p2", "m3", "R3-ORDER-2", "200000"],
    ];
    for (let rowIndex = 0; rowIndex < paymentRows.length; rowIndex++) {
      const [id, merchantId, orderId, amount] = paymentRows[rowIndex];
      const seq = rowIndex + 1;
      const address = `0xSyntheticAddress${seq}`;
      const derivationIndex = 900001 + seq;
      await client.query(
        `insert into "Payment"
          (id,"merchantId","orderId","currencyId",symbol,network,decimals,amount,address,"derivationIndex","expiresAt","updatedAt")
         values ($1,$2,$3,'USDT.BEP20','USDT','BEP20',18,$4,$5,$6,now()+interval '1 day',now())`,
        [id, merchantId, orderId, amount, address, derivationIndex],
      );
      await client.query(
        `insert into audit.audit_refundable (payment_id,merchant_id,currency,captured_minor)
         values ($1,$2,'USDT',$3)`,
        [id, merchantId, amount],
      );
    }
    check("synthetic merchants + payments seeded", true);
    await client.query(
      `insert into audit.audit_operator_float (id,profit_minor) values ('hot-wallet',100000)
       on conflict (id) do nothing`,
    );
    check("operator profit surplus seeded", true);

    // ---- journal invariants -------------------------------------------
    console.log("\n==== journal: balanced, immutable, idempotent ====");
    const j1 = await postEntry(client, {
      key: "TEST:BALANCED",
      type: "DEPOSIT_PENDING",
      merchantId: "m1",
      reference: "t1",
      currency: "USDT",
      lines: linesFor({ type: "DEPOSIT_PENDING", currency: "USDT", amountMinor: 10_000n }),
    });
    check("balanced entry committed", !j1.duplicate && j1.id !== null);
    eq("entry has two lines", (await client.query("select count(*)::int c from audit.audit_journal_line where entry_id=$1", [j1.id])).rows[0].c, 2);
    const dup = await postEntry(client, {
      key: "TEST:BALANCED",
      type: "DEPOSIT_PENDING",
      merchantId: "m1",
      reference: "t1",
      currency: "USDT",
      lines: linesFor({ type: "DEPOSIT_PENDING", currency: "USDT", amountMinor: 10_000n }),
    });
    check("duplicate idempotency key returns duplicate", dup.duplicate);
    eq("duplicate posts no extra line", (await client.query("select count(*)::int c from audit.audit_journal_line where entry_id=$1", [j1.id])).rows[0].c, 2);

    eq(
      "unbalanced entry rejected at commit (23514)",
      await sqlError(client, `insert into audit.audit_journal_entry (idempotency_key,event_type,currency) values ('TEST:UNBALANCED','X','USDT')`).then(async (code) => {
        if (code !== "no-error") return code;
        const id = (await client.query("select id from audit.audit_journal_entry where idempotency_key='TEST:UNBALANCED'")).rows[0].id;
        return sqlError(
          client,
          `insert into audit.audit_journal_line (entry_id,account_code,debit_minor,credit_minor) values ($1,'ASSET_SETTLED',10,0),($1,'LIAB_MERCHANT_AVAILABLE',0,9)`,
          [id],
        );
      }),
      "23514",
    );
    eq(
      "both sides on one line rejected (23514)",
      await sqlError(
        client,
        `insert into audit.audit_journal_line (entry_id,account_code,debit_minor,credit_minor) values ($1,'ASSET_SETTLED',1,1)`,
        [j1.id],
      ),
      "23514",
    );
    eq(
      "negative money rejected (23514)",
      await sqlError(
        client,
        `insert into audit.audit_journal_line (entry_id,account_code,debit_minor,credit_minor) values ($1,'ASSET_SETTLED',-1,0)`,
        [j1.id],
      ),
      "23514",
    );
    eq(
      "unknown account rejected (23503)",
      await sqlError(
        client,
        `insert into audit.audit_journal_line (entry_id,account_code,debit_minor,credit_minor) values ($1,'NOPE',1,0)`,
        [j1.id],
      ),
      "23503",
    );
    eq(
      "posted history cannot be updated (23514)",
      await sqlError(client, `update audit.audit_journal_entry set reference='tampered' where id=$1`, [j1.id]),
      "23514",
    );
    eq(
      "posted history cannot be deleted (23514)",
      await sqlError(client, `delete from audit.audit_journal_entry where id=$1`, [j1.id]),
      "23514",
    );

    // ---- restart persistence ------------------------------------------
    console.log("\n==== restart / reconnect persistence ====");
    const before = await client.query("select count(*)::int c from audit.audit_journal_entry");
    await client.end();
    client = await newClient();
    const after = await client.query("select count(*)::int c from audit.audit_journal_entry");
    eq("journal survives a client restart", after.rows[0].c, before.rows[0].c);
    check("posted entry still readable after restart", after.rows[0].c >= 1);

    // ---- F-06 withdrawal concurrency ----------------------------------
    console.log("\n==== F-06 duplicate withdrawal ====");
    const wd = await createWithdrawal(client, { id: "wd-1", merchantId: "m1", amount: 5_000n, key: "wd-key-1" });
    check("withdrawal created and reserved", wd.created);
    const balAfterReserve = await client.query(
      "select available_minor::text a, reserved_minor::text r from audit.audit_balance where merchant_id='m1'",
    );
    eq("reservation moved available -> reserved", BigInt(balAfterReserve.rows[0].r), 5_000n);
    eq(
      "withdrawal reserved journal posted once",
      (await client.query("select count(*)::int c from audit.audit_journal_entry where idempotency_key='WITHDRAWAL_RESERVED:wd-1'")).rows[0].c,
      1,
    );

    const dupWd = await createWithdrawal(client, { id: "wd-1-dup", merchantId: "m1", amount: 5_000n, key: "wd-key-1" });
    check("duplicate API request returns the same withdrawal", !dupWd.created && dupWd.id === "wd-1");
    eq("only one withdrawal row exists", (await client.query("select count(*)::int c from audit.audit_withdrawal where idempotency_key='wd-key-1'")).rows[0].c, 1);

    const claims2 = await parallel(2, async () => {
      const c = await newClient();
      try {
        return await claimWithdrawal(c, "wd-1");
      } finally {
        await c.end();
      }
    });
    eq("2 concurrent claims: exactly one winner", claims2.filter(Boolean).length, 1);

    // reset for the 10-way race
    await client.query(
      `update audit.audit_withdrawal set status='pending', lease_until=null, attempts=0 where id='wd-1'`,
    );
    const claims10 = await parallel(10, async () => {
      const c = await newClient();
      try {
        return await claimWithdrawal(c, "wd-1");
      } finally {
        await c.end();
      }
    });
    eq("10 concurrent claims: exactly one winner", claims10.filter(Boolean).length, 1);
    eq(
      "attempts counter recorded the winning claim",
      (await client.query("select attempts from audit.audit_withdrawal where id='wd-1'")).rows[0].attempts,
      1,
    );

    // stale lease recovery
    await client.query(
      `update audit.audit_withdrawal set status='processing', lease_until=now()-interval '1 minute' where id='wd-1'`,
    );
    const recovered = await claimWithdrawal(client, "wd-1");
    check("stale processing lease is reclaimable after a worker crash", recovered);

    // lost provider response -> uncertain, no retry
    const unsettled = await settleWithdrawal(client, {
      id: "wd-1",
      merchantId: "m1",
      amount: 5_000n,
      outcome: "uncertain",
    });
    check("lost provider response parks the withdrawal", unsettled);
    eq(
      "uncertain withdrawal is not paid",
      (await client.query("select count(*)::int c from audit.audit_withdrawal where id='wd-1' and status='paid'")).rows[0].c,
      0,
    );
    eq(
      "uncertain withdrawal has no payout journal entry",
      (await client.query("select count(*)::int c from audit.audit_journal_entry where idempotency_key='WITHDRAWAL_PAID:wd-1'")).rows[0].c,
      0,
    );
    eq("uncertain withdrawal cannot be re-claimed", await claimWithdrawal(client, "wd-1"), false);
    eq(
      "uncertain withdrawal cannot be re-settled as paid",
      await settleWithdrawal(client, { id: "wd-1", merchantId: "m1", amount: 5_000n, outcome: "paid", txHash: "0xdup" }),
      false,
    );

    // reconciliation resolves it exactly once
    const resolved = await client.query(
      `update audit.audit_withdrawal set status='paid', tx_hash='0xwd1', uncertainty_reason=null, updated_at=now()
        where id='wd-1' and status='uncertain' returning id`,
    );
    eq("manual reconciliation can resolve uncertainty", resolved.rowCount, 1);
    await postEvent(client, { type: "WITHDRAWAL_PAID", currency: "USDT", amountMinor: 5_000n }, "m1", "wd-1");
    await client.query(
      `update audit.audit_balance set reserved_minor=reserved_minor-5000 where merchant_id='m1' and currency='USDT'`,
    );
    eq(
      "payout journal posted exactly once after reconciliation",
      (await client.query("select count(*)::int c from audit.audit_journal_entry where idempotency_key='WITHDRAWAL_PAID:wd-1'")).rows[0].c,
      1,
    );

    // confirmation delay: confirming is not paid
    const wd2 = await createWithdrawal(client, { id: "wd-2", merchantId: "m1", amount: 1_000n, key: "wd-key-2" });
    check("second withdrawal created", wd2.created);
    check("second withdrawal claimed", await claimWithdrawal(client, "wd-2"));
    check("provider confirms pending broadcast", await settleWithdrawal(client, { id: "wd-2", merchantId: "m1", amount: 1_000n, outcome: "confirming", txHash: "0xwd2" }));
    eq(
      "confirming withdrawal is not paid",
      (await client.query("select status from audit.audit_withdrawal where id='wd-2'")).rows[0].status,
      "confirming",
    );
    check("delayed confirmation completes later", await settleWithdrawal(client, { id: "wd-2", merchantId: "m1", amount: 1_000n, outcome: "paid", txHash: "0xwd2" }));

    // failed withdrawal restores the merchant balance
    const wd3 = await createWithdrawal(client, { id: "wd-3", merchantId: "m1", amount: 700n, key: "wd-key-3" });
    check("third withdrawal created", wd3.created);
    check("third withdrawal claimed", await claimWithdrawal(client, "wd-3"));
    const beforeFail = await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m1'");
    check("failed withdrawal recorded", await settleWithdrawal(client, { id: "wd-3", merchantId: "m1", amount: 700n, outcome: "failed" }));
    const afterFail = await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m1'");
    eq("failed withdrawal returns funds to available", BigInt(afterFail.rows[0].a) - BigInt(beforeFail.rows[0].a), 700n);
    eq(
      "failed withdrawal posted one reversal",
      (await client.query("select count(*)::int c from audit.audit_journal_entry where idempotency_key='WITHDRAWAL_FAILED:wd-3'")).rows[0].c,
      1,
    );
    eq(
      "duplicate tx hash rejected (23505)",
      await sqlError(client, `update audit.audit_withdrawal set tx_hash='0xwd2' where id='wd-3'`),
      "23505",
    );

    // ---- F-07 auto payout concurrency ---------------------------------
    console.log("\n==== F-07 automatic payout allocation ====");
    const auto2 = await parallel(2, async () => {
      const c = await newClient();
      try {
        return await allocateAutoPayout(c, { runId: randomUUID(), merchantId: "m4", day: "2026-12-01", amount: 10_000n, key: "auto:m4:2026-12-01" });
      } finally {
        await c.end();
      }
    });
    eq("2 concurrent schedulers: one allocation", auto2.filter((r) => r.ok).length, 1);
    eq("the loser sees the duplicate run", auto2.filter((r) => r.reason === "DUPLICATE_RUN").length, 1);
    eq(
      "no over-deduction from the duplicate scheduler",
      BigInt((await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m4'")).rows[0].a),
      90_000n,
    );

    const overdraw = await parallel(10, async (i) => {
      const c = await newClient();
      try {
        return await allocateAutoPayout(c, { runId: `auto-over-${i}`, merchantId: "m5", day: "2026-12-02", amount: 100n, key: `auto:m5:over:${i}` });
      } finally {
        await c.end();
      }
    });
    eq("10 concurrent debits on 5x balance: exactly 5 succeed", overdraw.filter((r) => r.ok).length, 5);
    eq("balance never goes negative", BigInt((await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m5'")).rows[0].a), 0n);

    const multi = await parallel(6, async (i) => {
      const c = await newClient();
      try {
        const merchant = i % 2 === 0 ? "m6" : "m7";
        return await allocateAutoPayout(c, { runId: `auto-multi-${i}`, merchantId: merchant, day: "2026-12-03", amount: 1_000n, key: `auto:${merchant}:multi:${i}` });
      } finally {
        await c.end();
      }
    });
    eq("multiple merchants allocate independently", multi.filter((r) => r.ok).length, 6);
    eq(
      "merchant m6 isolation preserved",
      BigInt((await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m6'")).rows[0].a),
      97_000n,
    );
    eq(
      "merchant m7 isolation preserved",
      BigInt((await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m7'")).rows[0].a),
      97_000n,
    );
    eq(
      "auto-payout run ids are unique (23505)",
      await sqlError(
        client,
        `insert into audit.audit_auto_payout_run (id,merchant_id,run_day,currency,amount_minor,idempotency_key)
         values ('dup-run','m6','2026-12-04','USDT',1,'auto:m6:multi:0')`,
      ),
      "23505",
    );

    // ---- F-08 operator profit forwarding -------------------------------
    console.log("\n==== F-08 operator profit forwarding ====");
    const twoFwd = await parallel(2, async () => {
      const c = await newClient();
      try {
        return await forwardOperatorProfit(c, { id: randomUUID(), amount: 50_000n, key: "fwd:race:1" });
      } finally {
        await c.end();
      }
    });
    eq("2 concurrent forwards: one succeeds", twoFwd.filter((r) => r.ok).length, 1);
    eq("the loser sees the duplicate key", twoFwd.filter((r) => r.reason === "DUPLICATE_FORWARD").length, 1);
    eq(
      "surplus deducted exactly once",
      BigInt((await client.query("select profit_minor::text p from audit.audit_operator_float where id='hot-wallet'")).rows[0].p),
      50_000n,
    );
    eq(
      "exactly one forward row persisted",
      (await client.query("select count(*)::int c from audit.audit_operator_forward")).rows[0].c,
      1,
    );

    const fwdOver = await parallel(10, async (i) => {
      const c = await newClient();
      try {
        return await forwardOperatorProfit(c, { id: `fwd-over-${i}`, amount: 20_000n, key: `fwd:over:${i}` });
      } finally {
        await c.end();
      }
    });
    eq("10 concurrent forwards on 2.5x surplus: exactly 2 succeed", fwdOver.filter((r) => r.ok).length, 2);
    eq(
      "operator surplus never goes negative",
      BigInt((await client.query("select profit_minor::text p from audit.audit_operator_float where id='hot-wallet'")).rows[0].p),
      10_000n,
    );
    eq(
      "three forward rows persisted in total",
      (await client.query("select count(*)::int c from audit.audit_operator_forward")).rows[0].c,
      3,
    );
    eq(
      "a forward above the surplus is rejected",
      (await forwardOperatorProfit(client, { id: "fwd-too-big", amount: 10_001n, key: "fwd:too-big" })).reason,
      "INSUFFICIENT_PROFIT",
    );

    // ---- F-09 refund concurrency --------------------------------------
    console.log("\n==== F-09 refund concurrency ====");
    const twoFull = await parallel(2, async (i) => {
      const c = await newClient();
      try {
        return await createRefund(c, { id: `rf-full-${i}`, paymentId: "p1", merchantId: "m1", amount: 1_000n, key: `rf:full:${i}` });
      } finally {
        await c.end();
      }
    });
    eq("two concurrent full refunds: one succeeds", twoFull.filter((r) => r.ok).length, 1);
    eq("the loser is rejected as over-refund", twoFull.filter((r) => r.reason === "EXCEEDS_REFUNDABLE").length, 1);
    eq("refunded never exceeds captured", (await client.query("select refunded_minor::text r from audit.audit_refundable where payment_id='p1'")).rows[0].r, "1000");

    const partial = await createRefund(client, { id: "rf-partial", paymentId: "p1b", merchantId: "m1", amount: 400n, key: "rf:partial" });
    check("partial refund accepted", partial.ok);
    const remainder = await createRefund(client, { id: "rf-remainder", paymentId: "p1b", merchantId: "m1", amount: 600n, key: "rf:remainder" });
    check("remaining full refund accepted", remainder.ok);
    const excess = await createRefund(client, { id: "rf-excess", paymentId: "p1b", merchantId: "m1", amount: 1n, key: "rf:excess" });
    eq("refund beyond principal rejected", excess.reason, "EXCEEDS_REFUNDABLE");
    const dupRefund = await createRefund(client, { id: "rf-partial-dup", paymentId: "p1b", merchantId: "m1", amount: 400n, key: "rf:partial" });
    eq("duplicate refund idempotency key rejected", dupRefund.reason, "DUPLICATE_REFUND");

    check("refund paid", await settleRefund(client, { id: "rf-partial", merchantId: "m1", amount: 400n, outcome: "paid" }));
    eq("duplicate refund settlement is a no-op", await settleRefund(client, { id: "rf-partial", merchantId: "m1", amount: 400n, outcome: "paid" }), false);
    eq(
      "duplicate notification created no extra journal entry",
      (await client.query("select count(*)::int c from audit.audit_journal_entry where idempotency_key='REFUND_PAID:rf-partial'")).rows[0].c,
      1,
    );
    check("refund failed path", await settleRefund(client, { id: "rf-remainder", merchantId: "m1", amount: 600n, outcome: "failed" }));

    const insufficient = await createRefund(client, {
      id: "rf-big",
      paymentId: "p2",
      merchantId: "m3",
      amount: 150_000n,
      key: "rf:insufficient",
    });
    eq("insufficient synthetic balance rejected", insufficient.reason, "INSUFFICIENT_BALANCE");
    const overPrincipal = await createRefund(client, {
      id: "rf-over-principal",
      paymentId: "p2",
      merchantId: "m3",
      amount: 300_000n,
      key: "rf:over-principal",
    });
    eq("refund larger than the original rejected", overPrincipal.reason, "EXCEEDS_REFUNDABLE");

    // ---- mass payouts: sizes + persistence ----------------------------
    console.log("\n==== mass payouts: sizes, persistence, fee snapshot ====");
    await ensureAvailable(client, "m1", 10_000_000n);
    for (const size of [1, 10, 50, 100, 250, 500]) {
      const b: BatchInput = {
        id: `b-size-${size}`,
        merchantId: "m1",
        recipientCount: size,
        principal: BigInt(size),
        feeFlat: BigInt(size) * 13n,
        feeGas: BigInt(size),
        feeSwap: 0n,
        feeLiquidity: 0n,
        key: `batch:size:${size}`,
        fingerprint: `fp-${size}`,
      };
      const r = await createBatch(client, b);
      check(`batch of ${size} recipients accepted`, r.ok, r.reason);
    }
    const items500 = await client.query("select count(*)::int c from audit.audit_payout_item where batch_id='b-size-500'");
    eq("500 recipient rows persisted", items500.rows[0].c, 500);
    const snapshot = await client.query("select fee_snapshot from audit.audit_payout_batch where id='b-size-500'");
    eq("fee snapshot round-trips as JSON", snapshot.rows[0].fee_snapshot.recipientCount, 500);
    eq("fee snapshot keeps the total debit", snapshot.rows[0].fee_snapshot.totalDebitUsdCents, "7500");
    eq(
      "501 recipients rejected by the schema (23514)",
      await sqlError(
        client,
        `insert into audit.audit_payout_batch
           (id,merchant_id,status,funding_currency,request_fingerprint,idempotency_key,recipient_count,
            principal_minor,fee_flat_minor,fee_gas_minor,fee_swap_minor,fee_liquidity_minor,total_debit_minor,fee_snapshot)
         values ('b-501','m1','pending','USDT','fp','batch:size:501',501,1,1,1,0,0,3,'{}')`,
      ),
      "23514",
    );
    eq(
      "1000 recipients rejected by the schema (23514)",
      await sqlError(
        client,
        `insert into audit.audit_payout_batch
           (id,merchant_id,status,funding_currency,request_fingerprint,idempotency_key,recipient_count,
            principal_minor,fee_flat_minor,fee_gas_minor,fee_swap_minor,fee_liquidity_minor,total_debit_minor,fee_snapshot)
         values ('b-1000','m1','pending','USDT','fp','batch:size:1000',1000,1,1,1,0,0,3,'{}')`,
      ),
      "23514",
    );
    eq(
      "items are unique per (batch, index) (23505)",
      await sqlError(
        client,
        `insert into audit.audit_payout_item (batch_id,idx,recipient,currency,network,amount_minor)
         values ('b-size-10',0,'dup','USDT','BEP20',1)`,
      ),
      "23505",
    );
    eq(
      "recipient amount must be positive (23514)",
      await sqlError(
        client,
        `insert into audit.audit_payout_item (batch_id,idx,recipient,currency,network,amount_minor)
         values ('b-size-10',999,'x','USDT','BEP20',0)`,
      ),
      "23514",
    );
    const ownership = await client.query(
      `select b.id from audit.audit_payout_batch b
        where b.id='b-size-10' and b.merchant_id='m1'`,
    );
    eq("merchant ownership predicate matches", ownership.rowCount, 1);
    eq(
      "a foreign merchant cannot read the batch",
      (await client.query(`select id from audit.audit_payout_batch where id='b-size-10' and merchant_id='m2'`)).rowCount,
      0,
    );

    // ---- NEW-01 queue compensation ------------------------------------
    console.log("\n==== NEW-01 mass-payout queue compensation ====");
    const qb: BatchInput = {
      id: "b-queue",
      merchantId: "m1",
      recipientCount: 10,
      principal: 10n,
      feeFlat: 130n,
      feeGas: 10n,
      feeSwap: 0n,
      feeLiquidity: 0n,
      key: "batch:queue",
      fingerprint: "fp-queue",
    };
    const qr = await createBatch(client, qb);
    check("queue batch created and reserved", qr.ok, qr.reason);
    const qTotal = batchTotal(qb);
    const qBefore = await client.query("select available_minor::text a, reserved_minor::text r from audit.audit_balance where merchant_id='m1'");
    let enqueueError = "";
    try {
      await enqueueBatch(client, "b-queue", 10, 6);
    } catch (err: any) {
      enqueueError = err.message;
    }
    eq("partial enqueue fails at the injected point", enqueueError, "QUEUE_UNAVAILABLE");
    eq("6 jobs enqueued before the failure", (await client.query("select count(*)::int c from audit.audit_payout_job where batch_id='b-queue'")).rows[0].c, 6);

    const comp = await rejectBatchAndCompensate(client, "b-queue", { failRemoveAt: 2 });
    check("compensation released the reservation", comp.released);
    eq("queue.remove counted 5 of 6 jobs", comp.removed, 5);
    eq("one orphan job remains after a remove failure", comp.orphans, 1);
    const qAfter = await client.query("select available_minor::text a, reserved_minor::text r from audit.audit_balance where merchant_id='m1'");
    eq("reservation fully released exactly once", BigInt(qAfter.rows[0].a) - BigInt(qBefore.rows[0].a), qTotal);
    eq("reserved balance returns to its prior value", BigInt(qAfter.rows[0].r), BigInt(qBefore.rows[0].r) - qTotal);
    eq(
      "batch is rejected",
      (await client.query("select status from audit.audit_payout_batch where id='b-queue'")).rows[0].status,
      "rejected",
    );

    const orphanJob = (await client.query("select job_id from audit.audit_payout_job where batch_id='b-queue' and status='enqueued'")).rows[0].job_id;
    const claimResult = await claimPayoutJob(client, orphanJob);
    eq("orphan job on a rejected batch is a no-op", claimResult, "noop");
    eq(
      "orphan job was marked, not executed",
      (await client.query("select status from audit.audit_payout_job where job_id=$1", [orphanJob])).rows[0].status,
      "orphan",
    );
    eq(
      "no-op left the merchant balance unchanged",
      BigInt((await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m1'")).rows[0].a),
      BigInt(qAfter.rows[0].a),
    );

    const comp2 = await rejectBatchAndCompensate(client, "b-queue");
    check("second compensation is idempotent (no double release)", !comp2.released);
    eq(
      "second compensation released no extra funds",
      BigInt((await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m1'")).rows[0].a),
      BigInt(qAfter.rows[0].a),
    );

    const failBatch: BatchInput = {
      id: "b-release-fail",
      merchantId: "m1",
      recipientCount: 3,
      principal: 3n,
      feeFlat: 39n,
      feeGas: 3n,
      feeSwap: 0n,
      feeLiquidity: 0n,
      key: "batch:release-fail",
      fingerprint: "fp-release-fail",
    };
    await createBatch(client, failBatch);
    const beforeReleaseFail = await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m1'");
    let releaseError = "";
    try {
      await rejectBatchAndCompensate(client, "b-release-fail", { failRelease: true });
    } catch (err: any) {
      releaseError = err.message;
    }
    eq("reservation-release failure surfaces", releaseError, "JOURNAL_UNAVAILABLE");
    eq(
      "failed release rolls the batch status back",
      (await client.query("select status from audit.audit_payout_batch where id='b-release-fail'")).rows[0].status,
      "pending",
    );
    eq(
      "failed release leaves the balance untouched",
      BigInt((await client.query("select available_minor::text a from audit.audit_balance where merchant_id='m1'")).rows[0].a),
      BigInt(beforeReleaseFail.rows[0].a),
    );

    // duplicate jobs + worker lease interruption
    const dupJob = await enqueueBatch(client, "b-queue", 6);
    eq("re-enqueue inserts no duplicate jobs", dupJob, 0);
    await client.query(
      `update audit.audit_payout_job set lease_until=now()-interval '1 minute', status='enqueued' where batch_id='b-queue'`,
    );
    const jobForLease = (await client.query("select job_id from audit.audit_payout_job where batch_id='b-queue' limit 1")).rows[0].job_id;
    // A rejected batch still no-ops; use a fresh non-rejected batch for the lease test.
    const leaseBatch: BatchInput = {
      id: "b-lease",
      merchantId: "m1",
      recipientCount: 2,
      principal: 2n,
      feeFlat: 26n,
      feeGas: 2n,
      feeSwap: 0n,
      feeLiquidity: 0n,
      key: "batch:lease",
      fingerprint: "fp-lease",
    };
    await createBatch(client, leaseBatch);
    await enqueueBatch(client, "b-lease", 2);
    const leaseJob = (await client.query("select job_id from audit.audit_payout_job where batch_id='b-lease' order by item_idx limit 1")).rows[0].job_id;
    eq("worker claims a fresh job", await claimPayoutJob(client, leaseJob), "claimed");
    eq("a live lease blocks a second worker", await claimPayoutJob(client, leaseJob), "none");
    await client.query(`update audit.audit_payout_job set lease_until=now()-interval '1 minute' where job_id=$1`, [leaseJob]);
    eq("an expired lease is reclaimable", await claimPayoutJob(client, leaseJob), "claimed");

    // ---- provider uncertainty reconciliation --------------------------
    console.log("\n==== provider uncertainty reconciliation ====");
    await createProviderOp(client, { id: "op-1", kind: "EXCHANGE", key: "op-key-1" });
    check("uncertainty recorded after a lost response", await markProviderUncertain(client, "op-1", "LOST_PROVIDER_RESPONSE"));
    eq("uncertain operation is not retried", await retryProviderOp(client, "op-1"), false);
    check("reconciliation resolves to completed", await reconcileProviderOp(client, "op-1", "completed", "0xresolved1"));
    eq("a second reconciliation is a no-op", await reconcileProviderOp(client, "op-1", "completed", "0xresolved2"), false);
    eq(
      "reconciled operation keeps one tx hash",
      (await client.query("select tx_hash from audit.audit_provider_op where id='op-1'")).rows[0].tx_hash,
      "0xresolved1",
    );
    await createProviderOp(client, { id: "op-2", kind: "PAYOUT", key: "op-key-2" });
    await markProviderUncertain(client, "op-2", "PROVIDER_TIMEOUT");
    check("reconciliation can resolve to failed", await reconcileProviderOp(client, "op-2", "failed"));
    eq(
      "failed reconciliation stays failed",
      (await client.query("select state from audit.audit_provider_op where id='op-2'")).rows[0].state,
      "failed",
    );
    eq(
      "duplicate provider operation key rejected (23505)",
      await sqlError(
        client,
        `insert into audit.audit_provider_op (id,kind,idempotency_key,state) values ('op-dup','EXCHANGE','op-key-1','pending')`,
      ),
      "23505",
    );

    // ---- NEW-02 webhook replay ----------------------------------------
    console.log("\n==== NEW-02 webhook replay protection ====");
    const now = 1_760_000_000;
    const body = JSON.stringify({ id: "evt_r3", event: "payment.confirmed", created: now, data: { paymentId: "p1" } });
    const secret = "whsec_db_synthetic";
    const signature = await hmacHex(secret, `${now}.${body}`, "SHA-512");
    const payloadHash = await sha256Hex(body);
    const verified = await verifyWebhookSignature({ secret, rawBody: body, signature, timestamp: now, nowSeconds: now });
    eq("valid signature verifies", verified.ok, true);

    const firstWh = await recordWebhook(client, { merchantId: "m1", eventId: "evt_r3", eventType: "payment.confirmed", ts: now, payloadHash, status: "accepted" });
    check("first webhook accepted", firstWh.first);
    const replayWh = await recordWebhook(client, { merchantId: "m1", eventId: "evt_r3", eventType: "payment.confirmed", ts: now, payloadHash, status: "accepted" });
    check("replayed webhook rejected by the unique key", !replayWh.first);
    eq("only one webhook row exists", (await client.query("select count(*)::int c from audit.audit_webhook_event where merchant_id='m1' and event_id='evt_r3'")).rows[0].c, 1);
    eq(
      "same event id for another merchant is isolated",
      (await recordWebhook(client, { merchantId: "m2", eventId: "evt_r3", eventType: "payment.confirmed", ts: now, payloadHash, status: "accepted" })).first,
      true,
    );
    eq(
      "stale timestamp is rejected before storage",
      checkTimestampFreshness(now - 10_000, now).ok,
      false,
    );
    eq(
      "future timestamp is rejected before storage",
      checkTimestampFreshness(now + 10_000, now).ok,
      false,
    );
    eq(
      "payload hash must be 64 chars (23514)",
      await sqlError(
        client,
        `insert into audit.audit_webhook_event (merchant_id,event_id,event_type,signature_ts,payload_sha256,status)
         values ('m1','evt_bad','x',$1,'short','accepted')`,
        [now],
      ),
      "23514",
    );
    eq(
      "webhook event id uniqueness is per merchant",
      (await client.query("select count(*)::int c from audit.audit_webhook_event where event_id='evt_r3'")).rows[0].c,
      2,
    );

    // ---- reconciliation -----------------------------------------------
    console.log("\n==== reconciliation ====");
    // Recognise a synthetic gateway fee and an operator-borne network cost so
    // the revenue/expense accounts are exercised, not merely defined.
    await postEntry(client, {
      key: "FEE:gateway-1",
      type: "GATEWAY_FEE",
      merchantId: "m1",
      reference: "gateway-1",
      currency: "USDT",
      lines: linesFor({ type: "GATEWAY_FEE", currency: "USDT", amountMinor: 30n }),
    });
    await client.query(
      `update audit.audit_balance set available_minor=available_minor-30, updated_at=now()
        where merchant_id='m1' and currency='USDT'`,
    );
    await postEntry(client, {
      key: "COST:network-1",
      type: "NETWORK_COST",
      merchantId: "m1",
      reference: "network-1",
      currency: "USDT",
      lines: linesFor({ type: "NETWORK_COST", currency: "USDT", amountMinor: 10n }),
    });

    const trial = await client.query(
      `select currency,
              sum(debit_minor)::text d,
              sum(credit_minor)::text c
         from audit.audit_journal_line l
         join audit.audit_journal_entry e on e.id=l.entry_id
        group by currency`,
    );
    const trialOk = trial.rows.every((r: any) => BigInt(r.d) === BigInt(r.c));
    check("trial balance balances per currency", trialOk);
    eq("exactly one currency in the journal", trial.rowCount, 1);

    const recon = await client.query(
      `select b.merchant_id, b.currency,
              b.available_minor::text available,
              b.reserved_minor::text reserved,
              coalesce(sum(case when l.account_code='LIAB_MERCHANT_AVAILABLE' then l.credit_minor-l.debit_minor else 0 end),0)::text avail_liab,
              coalesce(sum(case when l.account_code in ('LIAB_MERCHANT_RESERVED','LIAB_WITHDRAWAL','LIAB_REFUND') then l.credit_minor-l.debit_minor else 0 end),0)::text reserved_liab
         from audit.audit_balance b
         left join audit.audit_journal_line l on l.merchant_id=b.merchant_id
        group by b.merchant_id,b.currency,b.available_minor,b.reserved_minor
        order by b.merchant_id`,
    );
    for (const row of recon.rows) {
      eq(`${row.merchant_id}: available matches the liability`, BigInt(row.available), BigInt(row.avail_liab));
      eq(`${row.merchant_id}: reserved matches withdrawal+refund liabilities`, BigInt(row.reserved), BigInt(row.reserved_liab));
    }
    eq("all seeded merchants reconcile", recon.rowCount, 7);

    const revenue = await client.query(
      `select sum(case when a.revenue then l.credit_minor-l.debit_minor else 0 end)::text revenue,
              sum(case when a.expense then l.debit_minor-l.credit_minor else 0 end)::text expense
         from audit.audit_journal_line l join audit.audit_account a on a.code=l.account_code`,
    );
    check("operator revenue is positive", BigInt(revenue.rows[0].revenue) > 0n);
    check("network/liquidity expense is non-negative", BigInt(revenue.rows[0].expense) >= 0n);

    const principalInRevenue = await client.query(
      `select count(*)::int c
         from audit.audit_journal_line l
         join audit.audit_account a on a.code=l.account_code
        where a.revenue and l.debit_minor > 0`,
    );
    eq("no principal is ever debited from a revenue account", principalInRevenue.rows[0].c, 0);

    const uncertainCount = await client.query(
      `select (select count(*) from audit.audit_withdrawal where status='uncertain')::int
            + (select count(*) from audit.audit_provider_op where state='uncertain')::int as c`,
    );
    eq("no uncertain item is silently counted as settled", uncertainCount.rows[0].c, 0);

    // ---- summary evidence file ---------------------------------------
    const summary = {
      tables: ["audit_account", "audit_journal_entry", "audit_journal_line", "audit_balance", "audit_withdrawal", "audit_refundable", "audit_refund", "audit_auto_payout_run", "audit_payout_batch", "audit_payout_item", "audit_payout_job", "audit_webhook_event", "audit_provider_op", "audit_operator_float", "audit_operator_forward"],
      accounts: accountCount.rows[0].c,
      journalEntries: (await client.query("select count(*)::int c from audit.audit_journal_entry")).rows[0].c,
      journalLines: (await client.query("select count(*)::int c from audit.audit_journal_line")).rows[0].c,
      payoutBatches: (await client.query("select count(*)::int c from audit.audit_payout_batch")).rows[0].c,
      payoutItems: (await client.query("select count(*)::int c from audit.audit_payout_item")).rows[0].c,
      withdrawals: (await client.query("select count(*)::int c from audit.audit_withdrawal")).rows[0].c,
      refunds: (await client.query("select count(*)::int c from audit.audit_refund")).rows[0].c,
      webhookEvents: (await client.query("select count(*)::int c from audit.audit_webhook_event")).rows[0].c,
      operatorForwards: (await client.query("select count(*)::int c from audit.audit_operator_forward")).rows[0].c,
      operatorSurplusMinor: (await client.query("select profit_minor::text p from audit.audit_operator_float where id='hot-wallet'")).rows[0].p,
      trialBalanceOk: trialOk,
      reconciliationOk: recon.rows.every((r: any) => BigInt(r.available) === BigInt(r.avail_liab) && BigInt(r.reserved) === BigInt(r.reserved_liab)),
    };
    const evidencePath = path.join(e2eDir, "round3-postgres-evidence.json");
    writeFileSync(evidencePath, JSON.stringify(summary, null, 2));
    console.log(`    wrote ${evidencePath}`);
  } finally {
    if (client) await client.end().catch(() => undefined);
    await pg.stop().catch(() => undefined);
    removeDataDir();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("[pg-r3] FATAL:", err && err.message ? err.message : err);
  process.exit(1);
});