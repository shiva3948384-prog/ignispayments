// Mass Payouts API + webhook engine unit tests (hermetic: no network, no Redis,
// no database, no funds).
//
//   npx tsx scripts/payouts-test.ts   (or: npm run payouts-test)
//
// Everything is injected: price/gas/swap oracles, the batch store, the
// idempotency store, the queue, the HTTP client, the EVM/Tron/ChangeNOW clients
// are all fakes, so the estimate math, the idempotency/balance rules, the nonce
// manager, the retry semantics and the HMAC-SHA512 signing are deterministic.

import {
  estimatePayoutBatch,
  normalizeBatchInput,
  MAX_PAYOUT_RECIPIENTS,
  type PayoutEstimateDeps,
} from "../src/lib/payouts/fees";
import {
  ApiError,
  type BalanceReader,
  type BatchStore,
  type Clock,
  type IdFactory,
  type IdempotencyStore,
  type PayoutBatchInput,
  type PayoutBatchRecord,
  type PayoutEstimate,
  type PayoutExecutor,
  type PayoutJobData,
  type QueuePort,
} from "../src/lib/payouts/types";
import { PayoutsService } from "../src/lib/payouts/payouts.service";
import { createPayoutsController } from "../src/lib/payouts/payouts.controller";
import { EvmNonceManager } from "../src/lib/payouts/nonce-manager";
import {
  CrossCurrencyExecutor,
  DirectEvmExecutor,
  estimateTronFeeUsdCents,
  isTransientError,
  PermanentPayoutError,
  PayoutExecutorRouter,
  TransientPayoutError,
  TronExecutor,
} from "../src/lib/payouts/execution";
import { confirmPayoutItem, processPayoutJob } from "../src/lib/payouts/payout.worker";
import {
  buildPayInEnvelope,
  buildPayoutEnvelope,
  buildPayoutWebhookData,
  canonicalJson,
  hmacSha512Hex,
  isRetryableStatus,
  SIGNATURE_HEADER,
  NOWPAYMENTS_SIGNATURE_HEADER,
  signCanonical,
  signRaw,
  timingSafeEqualHex,
  verifyCanonical,
  verifyRaw,
  WebhookService,
  type PayInWebhookData,
  type WebhookEnvelope,
  type WebhookHttpPort,
  type WebhookLogStore,
  type WebhookSubscription,
} from "../src/lib/webhooks/webhook.service";
import type { FeeBreakdownDTO } from "../src/lib/fee/feeEngine";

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
  const show = (v: unknown): string =>
    JSON.stringify(v, (_k, val) => (typeof val === "bigint" ? val.toString() : val));
  check(label, got === want, `got ${show(got)} want ${show(want)}`);
}

async function expectApiError(
  label: string,
  fn: () => Promise<unknown>,
  code: string,
  status?: number,
): Promise<void> {
  try {
    await fn();
    check(label, false, "did not throw");
  } catch (e) {
    const ok =
      e instanceof ApiError && e.code === code && (status === undefined || e.status === status);
    check(label, ok, `got ${(e as ApiError)?.code ?? String(e)}/${(e as ApiError)?.status}`);
  }
}

async function expectThrow(label: string, fn: () => Promise<unknown>, type: unknown): Promise<void> {
  try {
    await fn();
    check(label, false, "did not throw");
  } catch (e) {
    check(label, e instanceof (type as new (...a: unknown[]) => unknown), `got ${String(e)}`);
  }
}

/* =============================== fixtures =============================== */

const PRICES: Record<string, bigint> = {
  "USDT.BEP20": 100n,
  "USDT.TRC20": 100n,
  BTC: 6_000_000n,
  LTC: 8_000n,
  SOL: 15_000n,
};
const DECIMALS: Record<string, number> = {
  "USDT.BEP20": 6,
  "USDT.TRC20": 6,
  BTC: 8,
  LTC: 8,
  SOL: 9,
};

function estDeps(over: Partial<PayoutEstimateDeps> = {}): PayoutEstimateDeps {
  return {
    async priceUsdCents(c) {
      const p = PRICES[c];
      if (!p) throw new Error("no price");
      return p;
    },
    decimals(c) {
      const d = DECIMALS[c];
      if (d === undefined) throw new Error("no decimals");
      return d;
    },
    async gasUsdCents() {
      return 5n;
    },
    // Reference FX ₹80/USD: ₹10 = 12.5¢ -> 13¢ (rounds up).
    fxMicro: () => 80_000_000n,
    now: () => new Date("2026-11-29T12:00:00.000Z"),
    ...over,
  };
}

const FIXED_ISO = "2026-11-29T12:00:00.000Z";
const recipient = (over: Partial<PayoutBatchInput["recipients"][number]> = {}) => ({
  address: "0xA",
  amount: "1",
  currency: "USDT.BEP20",
  network: "BEP20",
  ...over,
});

function memStore(initial: PayoutBatchRecord[] = []) {
  const batches = new Map<string, PayoutBatchRecord>(initial.map((b) => [b.id, b]));
  const calls = { create: 0, updateItem: 0, updateBatch: 0 };
  const store: BatchStore = {
    async create(b) {
      calls.create++;
      batches.set(b.id, b);
    },
    async get(id) {
      return batches.get(id) ?? null;
    },
    async updateItem(batchId, itemId, patch) {
      calls.updateItem++;
      const b = batches.get(batchId);
      const it = b?.items.find((i) => i.id === itemId);
      if (it) Object.assign(it, patch);
    },
    async updateBatch(batchId, patch) {
      calls.updateBatch++;
      const b = batches.get(batchId);
      if (b) Object.assign(b, patch);
    },
    // Atomic claim (single synchronous CAS in this fake). Round 2 makes the
    // worker REQUIRE this; the fake now implements it instead of opting out.
    async claimItem(batchId, itemId, from, to, patch) {
      const b = batches.get(batchId);
      const it = b?.items.find((i) => i.id === itemId);
      if (!it || !from.includes(it.status)) return false;
      it.status = to;
      if (patch) Object.assign(it, patch);
      return true;
    },
  };
  return { batches, calls, store };
}

function fakeQueue() {
  const jobs: Array<{ name: string; data: unknown; opts?: unknown }> = [];
  const removed: string[] = [];
  const queue: QueuePort = {
    async add(name, data, opts) {
      jobs.push({ name, data, opts });
    },
    // Round 2 strict safety: queue.remove is required for compensation.
    async remove(_name, jobId) {
      removed.push(jobId);
      const i = jobs.findIndex((j) => (j.opts as { jobId?: string } | undefined)?.jobId === jobId);
      if (i >= 0) jobs.splice(i, 1);
    },
  };
  return { jobs, removed, queue };
}

function fakeIdem(kind: "new" | "replay" | "conflict" | "in_progress", batchId = "bX") {
  const calls = { begin: 0, complete: 0, abort: 0 };
  const idempotency: IdempotencyStore = {
    async begin() {
      calls.begin++;
      if (kind === "replay") return { kind: "replay", batchId };
      return { kind } as { kind: "new" } | { kind: "conflict" } | { kind: "in_progress" };
    },
    async complete() {
      calls.complete++;
    },
    async abort() {
      calls.abort++;
    },
  };
  return { calls, idempotency };
}

// Round 2: atomic reserve/release is now REQUIRED by the service. This fake
// keeps a mutable available balance so concurrent creates cannot over-commit.
const balanceOf = (v: bigint): BalanceReader => {
  let available = v;
  return {
    async availableUsdCents() {
      return available;
    },
    async reserveUsdCents(_merchantId, amountUsdCents) {
      if (available < amountUsdCents) return { ok: false, availableUsdCents: available };
      available -= amountUsdCents;
      return { ok: true, availableUsdCents: available };
    },
    async releaseUsdCents(_merchantId, amountUsdCents) {
      available += amountUsdCents;
    },
  };
};
const clockAt = (iso = FIXED_ISO): Clock => ({ now: () => new Date(iso) });
function idFactory(): IdFactory {
  let b = 0;
  let i = 0;
  return { batch: () => `batch_${++b}`, item: () => `item_${++i}` };
}

const TWO_USDT: PayoutBatchInput = {
  fundingCurrency: "USDT.BEP20",
  recipients: [recipient({ address: "0xA", amount: "10.5" }), recipient({ address: "0xB", amount: "4.25" })],
};

async function makeReceipt(): Promise<PayoutEstimate> {
  return estimatePayoutBatch(TWO_USDT, estDeps());
}

/* ================================= main ================================= */

async function main(): Promise<void> {
  /* ---------------------------- estimate math --------------------------- */
  const direct = await estimatePayoutBatch(TWO_USDT, estDeps());
  check("estimate: direct batch is valid", direct.valid, JSON.stringify(direct.errors));
  eq("estimate: principal = 1475 cents", direct.principalUsdCents, 1475n);
  eq("estimate: flat fee = 13 * recipients (Rs10 at Rs80/USD)", direct.flatFeeUsdCents, 26n);
  eq("estimate: gas total = 5 * 2", direct.networkGasUsdCents, 10n);
  eq("estimate: total required = principal + flat + gas", direct.totalRequiredUsdCents, 1511n);
  eq("estimate: recipient 0 route is DIRECT", direct.recipients[0].route, "DIRECT");
  eq(
    "estimate: line items sum to total",
    direct.lineItems.reduce((s, l) => s + l.amountUsdCents, 0n),
    direct.totalRequiredUsdCents,
  );
  eq("estimate: line items count = 5", direct.lineItems.length, 5);
  eq("estimate: quote expires in 60s", direct.quoteExpiresAt, "2026-11-29T12:01:00.000Z");

  const cross = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: [recipient({ address: "bc1", amount: "0.001", currency: "BTC", network: "BTC" })] },
    estDeps({
      gasUsdCents: async () => 40n,
      swapQuote: async () => ({ liquidityUsdCents: 7n, expiresAt: FIXED_ISO }),
    }),
  );
  eq("estimate: cross principal = 6000 cents", cross.principalUsdCents, 6000n);
  eq("estimate: cross swap-partner = 0.30% (18)", cross.swapPartnerFeeUsdCents, 18n);
  eq("estimate: cross liquidity from quote (7)", cross.liquidityUsdCents, 7n);
  eq("estimate: cross route", cross.recipients[0].route, "CROSS_CHAIN");
  eq("estimate: cross total = 6000+13+40+18+7", cross.totalRequiredUsdCents, 6078n);

  const noQuote = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: [recipient({ currency: "LTC", network: "LTC", amount: "1" })] },
    estDeps(),
  );
  check(
    "estimate: missing swap quote invalidates the estimate (under-quote guard)",
    noQuote.warnings.some((w) => w.startsWith("SWAP_QUOTE_UNAVAILABLE")) &&
      noQuote.errors.some((e) => e.startsWith("SWAP_QUOTE_UNAVAILABLE")) &&
      !noQuote.valid,
  );

  const gasFail = await estimatePayoutBatch(
    TWO_USDT,
    estDeps({ gasUsdCents: async () => { throw new Error("rpc down"); } }),
  );
  eq("estimate: gas failure falls back to 0", gasFail.networkGasUsdCents, 0n);
  check(
    "estimate: gas failure invalidates the estimate (under-quote guard)",
    gasFail.warnings.some((w) => w.startsWith("GAS_ESTIMATE_UNAVAILABLE")) &&
      gasFail.errors.some((e) => e.startsWith("GAS_ESTIMATE_UNAVAILABLE")) &&
      !gasFail.valid,
  );

  const badAddress = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: [recipient({ address: "" })] },
    estDeps(),
  );
  check("estimate: missing address is reported", !badAddress.valid && badAddress.errors[0] === "RECIPIENT_ADDRESS_MISSING:0");

  const badCurrency = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: [recipient({ currency: "DOGE" })] },
    estDeps(),
  );
  check("estimate: unsupported currency reported", badCurrency.errors.some((e) => e === "UNSUPPORTED_CURRENCY:0"));

  const badAmount = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: [recipient({ amount: "abc" })] },
    estDeps(),
  );
  check("estimate: invalid amount reported", badAmount.errors.some((e) => e === "INVALID_AMOUNT:0"));

  const zeroAmount = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: [recipient({ amount: "0" })] },
    estDeps(),
  );
  check("estimate: non-positive amount reported", zeroAmount.errors.some((e) => e === "NON_POSITIVE_AMOUNT:0"));

  const noPrice = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: [recipient({ currency: "SOL", network: "SOL" })] },
    estDeps({ priceUsdCents: async () => { throw new Error("oracle"); } }),
  );
  check("estimate: price unavailable reported", noPrice.errors.some((e) => e === "PRICE_UNAVAILABLE:0"));

  const empty = await estimatePayoutBatch({ fundingCurrency: "USDT.BEP20", recipients: [] }, estDeps());
  check("estimate: zero recipients invalid", !empty.valid && empty.errors.includes("NO_RECIPIENTS"));

  const many = await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: Array.from({ length: MAX_PAYOUT_RECIPIENTS + 1 }, () => recipient()) },
    estDeps(),
  );
  check("estimate: over 500 recipients invalid", !many.valid && many.errors.includes("TOO_MANY_RECIPIENTS"));
  eq("estimate: exactly 500 is allowed", (await estimatePayoutBatch(
    { fundingCurrency: "USDT.BEP20", recipients: Array.from({ length: MAX_PAYOUT_RECIPIENTS }, () => recipient()) },
    estDeps(),
  )).valid, true);

  /* --------------------------- normalize input --------------------------- */
  await expectThrow("normalize: non-object throws", async () => normalizeBatchInput("x"), TypeError);
  await expectThrow("normalize: missing fundingCurrency throws", async () => normalizeBatchInput({ recipients: [] }), TypeError);
  await expectThrow("normalize: recipients must be array", async () => normalizeBatchInput({ fundingCurrency: "USDT.BEP20", recipients: {} }), TypeError);
  const norm = normalizeBatchInput({ fundingCurrency: " USDT.BEP20 ", recipients: [{ address: " 0xA ", amount: 5, currency: " USDT.BEP20 " }] });
  eq("normalize: trims + stringifies", norm.recipients[0].amount, "5");
  eq("normalize: trims currency", norm.recipients[0].currency, "USDT.BEP20");

  /* ------------------------------ service -------------------------------- */
  {
    const store = memStore();
    const q = fakeQueue();
    const idem = fakeIdem("new");
    const svc = new PayoutsService({
      estimate: estDeps(),
      store: store.store,
      idempotency: idem.idempotency,
      balance: balanceOf(100_000n),
      queue: q.queue,
      clock: clockAt(),
      ids: idFactory(),
    });

    const est = await svc.estimate("m1", TWO_USDT);
    eq("service.estimate: total required", est.totalRequiredUsdCents, 1511n);

    await expectApiError(
      "service.createBatch: short idempotency key rejected",
      () => svc.createBatch("m1", TWO_USDT, "short"),
      "IDEMPOTENCY_KEY_REQUIRED",
      400,
    );
    await expectApiError("service.createBatch: invalid body", () => svc.createBatch("m1", "x", "idem_key_12345678"), "INVALID_BODY", 400);

    const { batch, replayed } = await svc.createBatch("m1", TWO_USDT, "idem_key_12345678");
    check("service.createBatch: not a replay", replayed === false);
    eq("service.createBatch: batch status pending", batch.status, "pending");
    eq("service.createBatch: 2 items", batch.items.length, 2);
    eq("service.createBatch: item 0 queued", batch.items[0].status, "queued");
    eq("service.createBatch: receipt saved", batch.receipt.totalRequiredUsdCents, 1511n);
    eq("service.createBatch: enqueued 2 jobs", q.jobs.length, 2);
    eq("service.createBatch: job name", q.jobs[0].name, "payout.item");
    eq(
      "service.createBatch: job id is batch:item",
      (q.jobs[0].opts as { jobId: string }).jobId,
      `${batch.id}:${batch.items[0].id}`,
    );
    eq("service.createBatch: idempotency completed", idem.calls.complete, 1);
    eq("service.createBatch: idempotency aborted = 0", idem.calls.abort, 0);
  }

  {
    // Replay path
    const existing = await makeReceipt();
    const store = memStore([
      { id: "bX", merchantId: "m1", fundingCurrency: "USDT.BEP20", idempotencyKey: "k", status: "pending", recipientCount: 2, receipt: existing, items: [], createdAt: FIXED_ISO, updatedAt: FIXED_ISO },
    ]);
    const q = fakeQueue();
    const idem = fakeIdem("replay", "bX");
    const svc = new PayoutsService({
      estimate: estDeps(), store: store.store, idempotency: idem.idempotency,
      balance: balanceOf(100_000n), queue: q.queue, clock: clockAt(), ids: idFactory(),
    });
    const { batch, replayed } = await svc.createBatch("m1", TWO_USDT, "idem_key_12345678");
    check("service: replay returns the existing batch", replayed === true && batch.id === "bX");
    eq("service: replay enqueues nothing", q.jobs.length, 0);
    eq("service: replay does not re-complete idempotency", idem.calls.complete, 0);
  }

  for (const kind of ["conflict", "in_progress"] as const) {
    const store = memStore();
    const q = fakeQueue();
    const idem = fakeIdem(kind);
    const svc = new PayoutsService({
      estimate: estDeps(), store: store.store, idempotency: idem.idempotency,
      balance: balanceOf(100_000n), queue: q.queue, clock: clockAt(), ids: idFactory(),
    });
    await expectApiError(
      `service.createBatch: ${kind} rejected`,
      () => svc.createBatch("m1", TWO_USDT, "idem_key_12345678"),
      kind === "conflict" ? "IDEMPOTENCY_CONFLICT" : "IDEMPOTENCY_IN_PROGRESS",
      409,
    );
  }

  {
    // Insufficient balance
    const store = memStore();
    const q = fakeQueue();
    const idem = fakeIdem("new");
    const svc = new PayoutsService({
      estimate: estDeps(), store: store.store, idempotency: idem.idempotency,
      balance: balanceOf(100n), queue: q.queue, clock: clockAt(), ids: idFactory(),
    });
    await expectApiError(
      "service.createBatch: insufficient balance",
      () => svc.createBatch("m1", TWO_USDT, "idem_key_12345678"),
      "INSUFFICIENT_BALANCE",
      402,
    );
    eq("service: idempotency aborted after balance failure", idem.calls.abort, 1);
    eq("service: nothing enqueued after balance failure", q.jobs.length, 0);
  }

  {
    // Invalid estimate -> 422, aborted
    const store = memStore();
    const q = fakeQueue();
    const idem = fakeIdem("new");
    const svc = new PayoutsService({
      estimate: estDeps(), store: store.store, idempotency: idem.idempotency,
      balance: balanceOf(100_000n), queue: q.queue, clock: clockAt(), ids: idFactory(),
    });
    const bad: PayoutBatchInput = { fundingCurrency: "USDT.BEP20", recipients: [recipient({ amount: "0" })] };
    await expectApiError("service.createBatch: invalid batch -> 422", () => svc.createBatch("m1", bad, "idem_key_12345678"), "INVALID_PAYOUT_BATCH", 422);
    eq("service: aborted after invalid batch", idem.calls.abort, 1);
  }

  {
    // getBatch ownership
    const receipt = await makeReceipt();
    const { store } = memStore([
      { id: "batch_own", merchantId: "m1", fundingCurrency: "USDT.BEP20", idempotencyKey: "k", status: "completed", recipientCount: 2, receipt, items: [], createdAt: FIXED_ISO, updatedAt: FIXED_ISO },
    ]);
    const svc = new PayoutsService({
      estimate: estDeps(), store, idempotency: fakeIdem("new").idempotency,
      balance: balanceOf(0n), queue: fakeQueue().queue, clock: clockAt(), ids: idFactory(),
    });
    const got = await svc.getBatch("m1", "batch_own");
    eq("service.getBatch: returns own batch", got.id, "batch_own");
    await expectApiError("service.getBatch: other merchant -> 404", () => svc.getBatch("m2", "batch_own"), "BATCH_NOT_FOUND", 404);
    await expectApiError("service.getBatch: unknown -> 404", () => svc.getBatch("m1", "nope"), "BATCH_NOT_FOUND", 404);
  }

  /* ----------------------------- controller ------------------------------ */
  {
    const { store } = memStore();
    const q = fakeQueue();
    const idem = fakeIdem("new");
    const svc = new PayoutsService({
      estimate: estDeps(), store, idempotency: idem.idempotency,
      balance: balanceOf(100_000n), queue: q.queue, clock: clockAt(), ids: idFactory(),
    });
    const ctrl = createPayoutsController({ auth: async () => ({ merchantId: "m1" }), service: svc });

    const estRes = await ctrl.estimate(
      new Request("http://x/v1/payouts/estimate", { method: "POST", body: JSON.stringify(TWO_USDT) }),
    );
    eq("controller.estimate: 200", estRes.status, 200);
    const estJson = (await estRes.json()) as { totalRequiredUsdCents: string };
    eq("controller.estimate: bigint serialised as string", estJson.totalRequiredUsdCents, "1511");

    const noKey = await ctrl.createBatch(
      new Request("http://x/v1/payouts/batch", { method: "POST", body: JSON.stringify(TWO_USDT) }),
    );
    eq("controller.createBatch: missing key -> 400", noKey.status, 400);

    const created = await ctrl.createBatch(
      new Request("http://x/v1/payouts/batch", { method: "POST", headers: { "idempotency-key": "idem_key_12345678" }, body: JSON.stringify(TWO_USDT) }),
    );
    eq("controller.createBatch: 201", created.status, 201);
    const createdJson = (await created.json()) as { id: string };
    const got = await ctrl.getBatch(new Request("http://x/v1/payouts/x"), createdJson.id);
    eq("controller.getBatch: 200", got.status, 200);

    const unauth = createPayoutsController({ auth: async () => null, service: svc });
    const denied = await unauth.estimate(new Request("http://x", { method: "POST", body: "{}" }));
    eq("controller: unauthenticated -> 401", denied.status, 401);

    const badJson = await ctrl.estimate(new Request("http://x", { method: "POST", body: "{not json" }));
    eq("controller: invalid json -> 400", badJson.status, 400);
  }

  /* --------------------------- nonce manager ----------------------------- */
  {
    const fetched: string[] = [];
    const nm = new EvmNonceManager({
      async fetchPendingNonce(_chain, addr) {
        fetched.push(addr);
        return 5n;
      },
    });
    eq("nonce: first acquire = pending", (await nm.acquire("bsc", "0xHOT"))[0], 5n);
    eq("nonce: second acquire increments", (await nm.acquire("bsc", "0xHOT"))[0], 6n);
    eq("nonce: batch of 3 is consecutive", (await nm.acquire("bsc", "0xHOT", 3)).join(","), "7,8,9");
    eq("nonce: peek = next", nm.peek("bsc", "0xHOT"), 10n);
    eq("nonce: chain read once per key", fetched.length, 1);
    eq("nonce: different address is independent", (await nm.acquire("bsc", "0xOTHER"))[0], 5n);
    eq("nonce: different chain is independent", (await nm.acquire("polygon", "0xHOT"))[0], 5n);
    eq("nonce: peek unknown address = null", nm.peek("bsc", "0xNONE"), null);
  }
  {
    // Concurrency: two parallel reservations must be distinct & consecutive.
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 100n; } });
    const [a, b] = await Promise.all([nm.acquire("bsc", "0xHOT"), nm.acquire("bsc", "0xHOT")]);
    const set = [a[0], b[0]].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    eq("nonce: concurrent reservations are consecutive", set.join(","), "100,101");
  }
  {
    // release only drops the most recently reserved nonce.
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 100n; } });
    await nm.acquire("bsc", "0xHOT"); // 100, next 101
    await nm.release("bsc", "0xHOT", 100n);
    eq("nonce: release latest rewinds", (await nm.acquire("bsc", "0xHOT"))[0], 100n);
    await nm.acquire("bsc", "0xHOT"); // 101, next 102
    await nm.release("bsc", "0xHOT", 100n); // stale -> ignored
    eq("nonce: release of a stale nonce is ignored", (await nm.acquire("bsc", "0xHOT"))[0], 102n);
  }
  {
    let reads = 0;
    const nm = new EvmNonceManager({ async fetchPendingNonce() { reads++; return 7n; } });
    await nm.acquire("bsc", "0xHOT");
    await nm.reset("bsc", "0xHOT");
    await nm.acquire("bsc", "0xHOT");
    eq("nonce: reset forces a re-read", reads, 2);
  }

  /* ------------------------------ execution ------------------------------ */
  function evmOps(over: Record<string, unknown> = {}) {
    const calls = { sign: 0, broadcast: 0, plan: 0 };
    const ops = {
      chainFor: () => "bsc",
      decimals: () => 6,
      fromAddress: async () => "0xHOT",
      planTransfer: async () => {
        calls.plan++;
        return { to: "0xA", value: 1000n };
      },
      sign: async () => {
        calls.sign++;
        return { raw: "0xraw", hash: "0xsigned" };
      },
      broadcast: async () => {
        calls.broadcast++;
        return "0xtx";
      },
      receiptStatus: async () => "success",
      ...over,
    };
    return { ops, calls };
  }
  const execReq = {
    batchId: "b",
    itemId: "i",
    fundingCurrency: "USDT.BEP20",
    recipient: { address: "0xA", amount: "1.5", currency: "USDT.BEP20", network: "BEP20" },
    amountUsdCents: 150n,
  };

  {
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 5n; } });
    const { ops, calls } = evmOps();
    const ex = new DirectEvmExecutor({ ops: ops as never, nonceManager: nm });
    const res = await ex.execute(execReq);
    eq("evm: fresh payout is confirming", res.status, "confirming");
    eq("evm: returns tx hash", res.txHash, "0xtx");
    eq("evm: returns nonce", res.nonce, "5");
    eq("evm: signed once", calls.sign, 1);
    eq("evm: broadcast once", calls.broadcast, 1);
  }
  {
    // Retry must NOT re-sign.
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 9n; } });
    const { ops, calls } = evmOps({ receiptStatus: async () => "success" });
    const ex = new DirectEvmExecutor({ ops: ops as never, nonceManager: nm });
    const res = await ex.execute(execReq, { txHash: "0xold", nonce: "3" });
    eq("evm: confirmed retry -> completed", res.status, "completed");
    eq("evm: retry does not re-sign", calls.sign, 0);
    eq("evm: retry does not broadcast", calls.broadcast, 0);
  }
  {
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 9n; } });
    const { ops } = evmOps({ receiptStatus: async () => "pending" });
    const ex = new DirectEvmExecutor({ ops: ops as never, nonceManager: nm });
    const res = await ex.execute(execReq, { txHash: "0xold" });
    eq("evm: pending retry stays confirming", res.status, "confirming");
  }
  {
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 9n; } });
    const { ops } = evmOps({ receiptStatus: async () => "failed" });
    const ex = new DirectEvmExecutor({ ops: ops as never, nonceManager: nm });
    await expectThrow("evm: reverted retry -> permanent", () => ex.execute(execReq, { txHash: "0xold" }), PermanentPayoutError);
  }
  {
    // Transient broadcast failure keeps the reserved nonce (no gap on retry).
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 20n; } });
    const { ops } = evmOps({ broadcast: async () => { throw new Error("ETIMEDOUT"); } });
    const ex = new DirectEvmExecutor({ ops: ops as never, nonceManager: nm });
    try {
      await ex.execute(execReq);
      check("evm: transient broadcast throws", false);
    } catch (e) {
      check("evm: transient broadcast throws", true);
      check("evm: transient classified retryable", isTransientError(e));
    }
    eq("evm: nonce kept after broadcast attempt", nm.peek("bsc", "0xHOT"), 21n);
  }
  {
    // Failure BEFORE broadcast releases the nonce.
    const nm = new EvmNonceManager({ async fetchPendingNonce() { return 30n; } });
    const { ops } = evmOps({ planTransfer: async () => { throw new Error("plan failed"); } });
    const ex = new DirectEvmExecutor({ ops: ops as never, nonceManager: nm });
    await expectThrow("evm: pre-broadcast failure throws", () => ex.execute(execReq), Error);
    eq("evm: nonce released after pre-broadcast failure", nm.peek("bsc", "0xHOT"), 30n);
  }
  check("transient: timeout is retryable", isTransientError(new Error("request timeout")));
  check("transient: 429 is retryable", isTransientError(new Error("HTTP 429 too many requests")));
  check("transient: explicit Permanent is not", !isTransientError(new PermanentPayoutError("X")));
  check("transient: explicit Transient is", isTransientError(new TransientPayoutError("Y")));
  check("transient: ordinary error is not", !isTransientError(new Error("insufficient funds")));

  {
    const tronClient = {
      accountResources: async () => ({ energy: 0n, bandwidth: 0n, trxSun: 0n }),
      estimateTrc20Energy: async () => ({ energy: 100n, bandwidth: 10n }),
      energyPriceSun: async () => 100n,
      bandwidthPriceSun: async () => 1000n,
      trxPriceUsdCents: async () => 30n,
      planTrc20Transfer: async () => ({ raw: "0xraw", txHash: "0xtron" }),
      broadcast: async () => "0xtron",
      receiptStatus: async () => "success" as const,
    };
    const fee = await estimateTronFeeUsdCents({ client: tronClient, from: "T", to: "U", contract: "C", amount: 1n });
    eq("tron: energy+bandwidth shortfall fee = 1 cent", fee, 1n);
    const covered = await estimateTronFeeUsdCents({
      client: { ...tronClient, accountResources: async () => ({ energy: 1000n, bandwidth: 1000n, trxSun: 0n }) },
      from: "T", to: "U", contract: "C", amount: 1n,
    });
    eq("tron: fully covered costs 0", covered, 0n);
    const usdt = {
      contractFor: () => "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
      decimals: () => 6,
      fromAddress: async () => "T",
      client: tronClient,
    };
    const tex = new TronExecutor(usdt);
    const tres = await tex.execute({
      batchId: "b", itemId: "i", fundingCurrency: "USDT.TRC20",
      recipient: { address: "U", amount: "5", currency: "USDT.TRC20", network: "TRC20" }, amountUsdCents: 500n,
    });
    eq("tron: fresh transfer confirms", tres.status, "confirming");
    eq("tron: returns tx hash", tres.txHash, "0xtron");
  }

  {
    let status = "pending" as "pending" | "processing" | "completed" | "failed";
    let created = 0;
    const client = {
      async createPayout() {
        created++;
        return { id: "cn1", status, txHash: "0xcn" as string | undefined };
      },
      async getStatus() {
        return { status, txHash: "0xcn" as string | undefined };
      },
    };
    const cx = new CrossCurrencyExecutor({ client });
    const creq = {
      batchId: "b", itemId: "i", fundingCurrency: "USDT.BEP20",
      recipient: { address: "bc1", amount: "0.001", currency: "BTC", network: "BTC" }, amountUsdCents: 6000n,
    };
    const fresh = await cx.execute(creq);
    eq("cross: fresh creates a ChangeNOW payout", fresh.status, "confirming");
    eq("cross: returns provider ref", fresh.providerRef, "cn1");
    status = "completed";
    const done = await cx.execute(creq, { providerRef: "cn1" });
    eq("cross: completed status", done.status, "completed");
    eq("cross: does not create a second payout", created, 1);
    status = "failed";
    await expectThrow("cross: failed provider -> permanent", () => cx.execute(creq, { providerRef: "cn1" }), PermanentPayoutError);
  }

  {
    const calls: string[] = [];
    const make = (name: string): PayoutExecutor => ({ async execute() { calls.push(name); return { status: "confirming" }; } });
    const router = new PayoutExecutorRouter({
      isTron: (cur, net) => cur.endsWith("TRC20") || net === "TRC20",
      evm: make("evm"),
      tron: make("tron"),
      cross: make("cross"),
    });
    await router.execute(execReq); // funding == recipient -> evm
    await router.execute({
      ...execReq,
      fundingCurrency: "USDT.TRC20",
      recipient: { ...execReq.recipient, currency: "USDT.TRC20", network: "TRC20" },
    });
    await router.execute({ ...execReq, recipient: { ...execReq.recipient, currency: "BTC", network: "BTC" } });
    // Different network/asset than the funding currency is a cross-chain leg.
    await router.execute({ ...execReq, recipient: { ...execReq.recipient, currency: "USDT.TRC20", network: "TRC20" } });
    eq("router: direct evm", calls[0], "evm");
    eq("router: tron when funded in TRC20", calls[1], "tron");
    eq("router: cross-currency", calls[2], "cross");
    eq("router: same asset, other network is cross", calls[3], "cross");
  }

  /* -------------------------------- worker ------------------------------- */
  function batchWith(id: string, items: PayoutBatchRecord["items"]): PayoutBatchRecord {
    return {
      id, merchantId: "m1", fundingCurrency: "USDT.BEP20", idempotencyKey: "k", status: "pending",
      recipientCount: items.length, receipt: undefined as unknown as PayoutEstimate, items,
      createdAt: FIXED_ISO, updatedAt: FIXED_ISO,
    };
  }
  const itemOf = (n: number) => ({
    id: `item_${n}`, batchId: "batch_W", index: n - 1, address: "0xA", amount: "1",
    currency: "USDT.BEP20", network: "BEP20", amountUsdCents: 100n, status: "queued" as const,
    attempts: 0, updatedAt: FIXED_ISO,
  });
  const jobOf = (batchId: string, itemId: string): PayoutJobData => ({
    batchId, itemId, fundingCurrency: "USDT.BEP20",
    recipient: { address: "0xA", amount: "1", currency: "USDT.BEP20", network: "BEP20" },
    amountUsdCents: "100",
  });

  {
    const { store } = memStore([batchWith("batch_W", [itemOf(1)])]);
    const executor: PayoutExecutor = { async execute() { return { status: "confirming", txHash: "0xtx", nonce: "1" }; } };
    await processPayoutJob(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    const b = await store.get("batch_W");
    eq("worker: item confirming", b?.items[0].status, "confirming");
    eq("worker: attempts incremented", b?.items[0].attempts, 1);
    eq("worker: tx hash stored", b?.items[0].txHash, "0xtx");
    eq("worker: batch processing", b?.status, "processing");
  }
  {
    const { store } = memStore([batchWith("batch_W", [itemOf(1)])]);
    const executor: PayoutExecutor = { async execute() { return { status: "completed", txHash: "0xtx" }; } };
    await processPayoutJob(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    const b = await store.get("batch_W");
    eq("worker: item completed", b?.items[0].status, "completed");
    eq("worker: all-complete batch finalises completed", b?.status, "completed");
  }
  {
    const { store } = memStore([batchWith("batch_W", [itemOf(1)])]);
    const executor: PayoutExecutor = { async execute() { throw new TransientPayoutError("rpc timeout"); } };
    try {
      await processPayoutJob(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
      check("worker: transient error re-thrown for retry", false);
    } catch {
      check("worker: transient error re-thrown for retry", true);
    }
    const b = await store.get("batch_W");
    eq("worker: transient leaves item queued", b?.items[0].status, "queued");
    eq("worker: transient batch stays processing", b?.status, "processing");
  }
  {
    const { store } = memStore([batchWith("batch_W", [itemOf(1)])]);
    const executor: PayoutExecutor = { async execute() { throw new PermanentPayoutError("BAD_ADDRESS"); } };
    await processPayoutJob(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    const b = await store.get("batch_W");
    eq("worker: permanent error fails item", b?.items[0].status, "failed");
    eq("worker: single-failure batch fails", b?.status, "failed");
  }
  {
    const { store } = memStore([batchWith("batch_W", [itemOf(1), itemOf(2)])]);
    const executor: PayoutExecutor = {
      async execute(req) {
        if (req.itemId === "item_2") throw new PermanentPayoutError("BAD_ADDRESS");
        return { status: "completed", txHash: "0xok" };
      },
    };
    await processPayoutJob(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    await processPayoutJob(jobOf("batch_W", "item_2"), { store, executor, clock: clockAt() });
    const b = await store.get("batch_W");
    eq("worker: partial completion", b?.status, "partially_completed");
  }
  {
    // Idempotent: a completed item is a no-op.
    const { store, calls } = memStore([batchWith("batch_W", [{ ...itemOf(1), status: "completed" }])]);
    const executor: PayoutExecutor = { async execute() { throw new Error("should not be called"); } };
    await processPayoutJob(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    eq("worker: completed item skipped (no updates)", calls.updateItem, 0);
  }
  {
    // Confirmation poll only observes; never creates a new tx.
    const { store } = memStore([batchWith("batch_W", [{ ...itemOf(1), status: "confirming", txHash: "0xtx" }])]);
    const executor: PayoutExecutor = { async execute() { return { status: "completed", txHash: "0xtx" }; } };
    const r = await confirmPayoutItem(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    eq("worker.confirm: returns completed", r, "completed");
    eq("worker.confirm: batch finalised", (await store.get("batch_W"))?.status, "completed");
  }
  {
    const { store } = memStore([batchWith("batch_W", [itemOf(1)])]);
    const executor: PayoutExecutor = { async execute() { return { status: "completed" }; } };
    const r = await confirmPayoutItem(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    eq("worker.confirm: skips non-confirming items", r, "skipped");
  }
  {
    const { store } = memStore([batchWith("batch_W", [{ ...itemOf(1), status: "confirming", txHash: "0xtx" }])]);
    const executor: PayoutExecutor = { async execute() { throw new TransientPayoutError("timeout"); } };
    const r = await confirmPayoutItem(jobOf("batch_W", "item_1"), { store, executor, clock: clockAt() });
    eq("worker.confirm: transient stays confirming", r, "confirming");
  }

  /* ------------------------------- webhooks ------------------------------ */
  const VEC = "b42af09057bac1e2d41708e48a902e09b5ff7f12ab428a4fe86653c73dd248fb82f948a549f7b791a5b41915ee4d1ec3935357e4e2317250d0372afa2ebeeb3a";
  eq("webhook: HMAC-SHA512 known vector", await hmacSha512Hex("key", "The quick brown fox jumps over the lazy dog"), VEC);
  eq("webhook: canonical JSON sorts keys", canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  eq("webhook: canonical JSON keeps array order", canonicalJson({ a: [3, 1, 2] }), '{"a":[3,1,2]}');
  check("webhook: timingSafeEqualHex equal", timingSafeEqualHex("abcd", "abcd"));
  check("webhook: timingSafeEqualHex differs", !timingSafeEqualHex("abcd", "abce"));
  check("webhook: timingSafeEqualHex length", !timingSafeEqualHex("ab", "abcd"));
  check("webhook: retry on 500", isRetryableStatus(500) && isRetryableStatus(503));
  check("webhook: retry on 429", isRetryableStatus(429));
  check("webhook: retry on 408", isRetryableStatus(408));
  check("webhook: no retry on 400/404", !isRetryableStatus(400) && !isRetryableStatus(404));
  check("webhook: no retry on 200", !isRetryableStatus(200));

  const feeReceipt = {} as unknown as FeeBreakdownDTO;
  const now = new Date(FIXED_ISO);
  const payInData: PayInWebhookData = {
    paymentId: "p1", merchantId: "m1", status: "confirmed", payAddress: "0xDEP", payCurrency: "USDT.BEP20",
    network: "BEP20", amountReceived: "100", amountUsdCents: "10000", confirmations: 12, feeReceipt,
  };
  const env = buildPayInEnvelope({ id: "d1", now, livemode: true, data: payInData });
  eq("webhook: pay-in event name", env.event, "payment.confirmed");
  eq("webhook: created is unix seconds", env.created, Math.floor(now.getTime() / 1000));
  const failEnv = buildPayInEnvelope({ id: "d2", now, livemode: false, data: { ...payInData, status: "failed" } });
  eq("webhook: failed pay-in event", failEnv.event, "payment.failed");

  const payoutEnv = buildPayoutEnvelope({
    id: "d3", now, livemode: true,
    data: { batchId: "b", merchantId: "m1", status: "partially_completed", recipientCount: 2, completedCount: 1, failedCount: 1, totalRequiredUsdCents: "1", feeReceipt: undefined as unknown as PayoutEstimate, items: [] },
  });
  eq("webhook: payout event name", payoutEnv.event, "payout.batch.partially_completed");

  {
    // sign/verify roundtrips
    const body = JSON.stringify(env);
    const rawSig = await signRaw("whsec", body);
    check("webhook: verifyRaw accepts a good signature", await verifyRaw("whsec", body, rawSig));
    check("webhook: verifyRaw rejects a tampered body", !(await verifyRaw("whsec", body + " ", rawSig)));
    check("webhook: verifyRaw rejects a bad secret", !(await verifyRaw("other", body, rawSig)));
    const canSig = await signCanonical("whsec", env);
    check("webhook: verifyCanonical accepts a good signature", await verifyCanonical("whsec", body, canSig));
    check("webhook: verifyCanonical accepts re-ordered JSON", await verifyCanonical("whsec", JSON.stringify({ ...env, data: payInData }), canSig));
    check("webhook: verifyCanonical rejects a wrong signature", !(await verifyCanonical("whsec", body, VEC)));
    check("webhook: verifyCanonical rejects invalid JSON", !(await verifyCanonical("whsec", "not json", canSig)));
    check("webhook: empty signature rejected", !(await verifyCanonical("whsec", body, "")));
  }

  const sub: WebhookSubscription = { id: "sub1", merchantId: "m1", url: "https://hook.test/x", secret: "whsec", events: ["payment.confirmed"], active: true };
  {
    const calls: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> = [];
    const http: WebhookHttpPort = { async post(url, init) { calls.push({ url, init }); return { status: 200 }; } };
    const logs: unknown[] = [];
    const log: WebhookLogStore = { async record(e) { logs.push(e); } };
    const svc = new WebhookService({ http, log, clock: clockAt(), ids: { delivery: () => "d1" } });
    const res = await svc.deliver(sub, env);
    check("webhook.deliver: 200 -> ok", res.ok && res.status === 200);
    eq("webhook.deliver: one HTTP call", calls.length, 1);
    const headers = calls[0].init.headers;
    check("webhook.deliver: raw signature header present", typeof headers[SIGNATURE_HEADER] === "string");
    check("webhook.deliver: nowpayments signature header present", typeof headers[NOWPAYMENTS_SIGNATURE_HEADER] === "string");
    check(
      "webhook.deliver: raw header verifies against the sent body",
      await verifyRaw("whsec", calls[0].init.body, headers[SIGNATURE_HEADER]),
    );
    check(
      "webhook.deliver: canonical header verifies",
      await verifyCanonical("whsec", calls[0].init.body, headers[NOWPAYMENTS_SIGNATURE_HEADER]),
    );
    eq("webhook.deliver: log entry recorded", logs.length, 1);
    check("webhook.deliver: log marked ok", (logs[0] as { ok: boolean }).ok === true);
  }
  {
    const http: WebhookHttpPort = { async post() { return { status: 500 }; } };
    const svc = new WebhookService({ http, log: { async record() {} }, clock: clockAt(), ids: { delivery: () => "d1" } });
    const res = await svc.deliver(sub, env);
    check("webhook.deliver: 500 -> not ok", !res.ok);
    check("webhook.deliver: 500 schedules a retry", typeof res.retryAfterMs === "number" && res.retryAfterMs > 0);
  }
  {
    const http: WebhookHttpPort = { async post() { return { status: 500 }; } };
    const svc = new WebhookService({ http, log: { async record() {} }, clock: clockAt(), ids: { delivery: () => "d1" }, maxAttempts: 1 });
    const res = await svc.deliver(sub, env);
    check("webhook.deliver: no retry at max attempts", res.retryAfterMs === undefined);
  }
  {
    const http: WebhookHttpPort = { async post() { return { status: 400 }; } };
    const svc = new WebhookService({ http, log: { async record() {} }, clock: clockAt(), ids: { delivery: () => "d1" } });
    const res = await svc.deliver(sub, env);
    check("webhook.deliver: 400 is not retried", res.retryAfterMs === undefined && !res.ok);
  }
  {
    const http: WebhookHttpPort = { async post() { throw new Error("ECONNREFUSED"); } };
    const svc = new WebhookService({ http, log: { async record() {} }, clock: clockAt(), ids: { delivery: () => "d1" } });
    const res = await svc.deliver(sub, env);
    check("webhook.deliver: transport error is retryable", !res.ok && (res.retryAfterMs ?? 0) > 0);
    eq("webhook.deliver: transport error recorded", res.error, "ECONNREFUSED");
  }
  {
    const hits: string[] = [];
    const http: WebhookHttpPort = { async post(url) { hits.push(url); return { status: 200 }; } };
    const svc = new WebhookService({ http, log: { async record() {} }, clock: clockAt(), ids: { delivery: () => "d1" } });
    const results = await svc.dispatch(
      [
        sub,
        { ...sub, id: "sub2", url: "https://hook.test/inactive", active: false },
        { ...sub, id: "sub3", url: "https://hook.test/mismatch", events: ["payout.batch.completed"] },
      ],
      env,
    );
    eq("webhook.dispatch: only matching active subs", results.length, 1);
    eq("webhook.dispatch: one HTTP call", hits.length, 1);
    check("webhook.dispatch: hit the right URL", hits[0] === sub.url);
  }
  {
    const http: WebhookHttpPort = { async post() { return { status: 200 }; } };
    const svc = new WebhookService({ http, log: { async record() {} }, clock: clockAt(), ids: { delivery: () => "d1" } });
    const body = JSON.stringify(env);
    check("webhook.verifyIncoming: good canonical sig", await svc.verifyIncoming(body, "whsec", await signCanonical("whsec", env)));
    check("webhook.verifyIncoming: bad sig", !(await svc.verifyIncoming(body, "whsec", VEC)));
  }
  {
    const receiptStub = { totalRequiredUsdCents: 123n } as unknown as PayoutEstimate;
    const data = buildPayoutWebhookData({
      id: "b1", merchantId: "m1", status: "partially_completed", recipientCount: 2, receipt: receiptStub,
      items: [
        { index: 0, address: "0xA", currency: "USDT.BEP20", network: "BEP20", amount: "1", status: "completed", txHash: "0x1" },
        { index: 1, address: "0xB", currency: "USDT.BEP20", network: "BEP20", amount: "2", status: "failed", error: "BAD_ADDRESS" },
      ],
    });
    eq("webhook.payoutData: completed count", data.completedCount, 1);
    eq("webhook.payoutData: failed count", data.failedCount, 1);
    eq("webhook.payoutData: total required is a string", data.totalRequiredUsdCents, "123");
    eq("webhook.payoutData: item error carried", data.items[1].error, "BAD_ADDRESS");
  }

  /* ------------------------------- summary ------------------------------- */
  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();
