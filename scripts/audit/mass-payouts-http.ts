// AUDIT — Mass Payouts API validation over real (loopback) HTTP.
//
//   npx tsx scripts/audit/mass-payouts-http.ts
//
// Isolation: every port is in-memory (store, idempotency, balance, queue,
// price/gas/swap oracles). No database, no Redis, no provider keys, no funds.
// The only network traffic is 127.0.0.1 between this script and its own server.
//
// Covers: /v1/payouts/estimate, /v1/payouts/batch, /v1/payouts/:id, auth,
// cross-merchant isolation, idempotency (replay/conflict/in-progress),
// concurrent atomic balance reservation, partial enqueue compensation,
// recipient limits 1/10/50/100/250/500/501/1000, network-aware routing, the
// 32-bit fingerprint regression, and worker double-broadcast races.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { createPayoutsController } from "../../src/lib/payouts/payouts.controller";
import { PayoutsService, hashInput } from "../../src/lib/payouts/payouts.service";
import { processPayoutJob, confirmPayoutItem } from "../../src/lib/payouts/payout.worker";
import { PayoutUncertainError, TransientPayoutError } from "../../src/lib/payouts/execution";
import { SafetyError } from "../../src/lib/payouts/types";
import type {
  BalanceReader,
  BatchStore,
  Clock,
  IdFactory,
  IdempotencyStore,
  PayoutBatchInput,
  PayoutBatchRecord,
  PayoutExecuteRequest,
  PayoutExecutor,
  PayoutJobData,
  PayoutStatus,
  QueuePort,
} from "../../src/lib/payouts/types";
import { assertSimulationOnly } from "../../src/lib/audit/safetyGuard";

// APPLICATION SAFETY INTEGRATION: declare a simulation, then fail closed if the
// shell leaked a live flag or a live credential into this process.
process.env.AUDIT_SIMULATION ??= "1";
process.env.MOCK_PROVIDERS ??= "1";
assertSimulationOnly(process.env);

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

const MERCHANT_A = "test_key_a";
const MERCHANT_B = "test_key_b";

/* ============================== in-memory ports =========================== */

function cloneBatch(b: PayoutBatchRecord): PayoutBatchRecord {
  return { ...b, items: b.items.map((i) => ({ ...i })) };
}

class MemoryStore implements BatchStore {
  readonly batches = new Map<string, PayoutBatchRecord>();

  async create(batch: PayoutBatchRecord): Promise<void> {
    this.batches.set(batch.id, cloneBatch(batch));
  }
  async get(batchId: string): Promise<PayoutBatchRecord | null> {
    const b = this.batches.get(batchId);
    return b ? cloneBatch(b) : null;
  }
  async updateItem(
    batchId: string,
    itemId: string,
    patch: Partial<PayoutBatchRecord["items"][number]>,
  ): Promise<void> {
    const b = this.batches.get(batchId);
    const item = b?.items.find((i) => i.id === itemId);
    if (!b || !item) return;
    Object.assign(item, patch);
  }
  async updateBatch(batchId: string, patch: Partial<PayoutBatchRecord>): Promise<void> {
    const b = this.batches.get(batchId);
    if (!b) return;
    const items = b.items;
    Object.assign(b, patch);
    b.items = items;
  }
  async claimItem(
    batchId: string,
    itemId: string,
    from: PayoutStatus[],
    to: PayoutStatus,
    patch?: Partial<PayoutBatchRecord["items"][number]>,
  ): Promise<boolean> {
    const b = this.batches.get(batchId);
    const item = b?.items.find((i) => i.id === itemId);
    // No await between the check and the write: one atomic CAS in this process.
    // A production store MUST do this as `UPDATE ... WHERE status IN (...)`.
    if (!item || !from.includes(item.status)) return false;
    item.status = to;
    if (patch) Object.assign(item, patch);
    return true;
  }
}

class MemoryIdempotency implements IdempotencyStore {
  private rows = new Map<
    string,
    { merchantId: string; hash: string; status: "in_progress" | "done"; batchId?: string }
  >();
  private k(key: string, merchantId: string): string {
    return `${merchantId}:${key}`;
  }
  async begin(
    key: string,
    merchantId: string,
    requestHash: string,
  ): Promise<
    | { kind: "new" }
    | { kind: "replay"; batchId: string }
    | { kind: "conflict" }
    | { kind: "in_progress" }
  > {
    const row = this.rows.get(this.k(key, merchantId));
    if (!row) {
      this.rows.set(this.k(key, merchantId), {
        merchantId,
        hash: requestHash,
        status: "in_progress",
      });
      return { kind: "new" };
    }
    if (row.status === "in_progress") return { kind: "in_progress" };
    return row.hash === requestHash
      ? { kind: "replay", batchId: row.batchId! }
      : { kind: "conflict" };
  }
  async complete(key: string, merchantId: string, batchId: string): Promise<void> {
    const row = this.rows.get(this.k(key, merchantId));
    if (row) {
      row.status = "done";
      row.batchId = batchId;
    }
  }
  async abort(key: string, merchantId: string): Promise<void> {
    this.rows.delete(this.k(key, merchantId));
  }
}

class MemoryBalance implements BalanceReader {
  reserved = 0n;
  constructor(public availableCents: bigint) {}
  async availableUsdCents(): Promise<bigint> {
    return this.availableCents - this.reserved;
  }
  async reserveUsdCents(
    _merchantId: string,
    amountUsdCents: bigint,
  ): Promise<{ ok: boolean; availableUsdCents: bigint }> {
    const free = this.availableCents - this.reserved;
    if (free < amountUsdCents) return { ok: false, availableUsdCents: free };
    this.reserved += amountUsdCents;
    return { ok: true, availableUsdCents: this.availableCents - this.reserved };
  }
  async releaseUsdCents(_merchantId: string, amountUsdCents: bigint): Promise<void> {
    this.reserved -= amountUsdCents;
    if (this.reserved < 0n) this.reserved = 0n;
  }
}

type QueuedJob = { name: string; data: PayoutJobData; jobId: string };

class MemoryQueue implements QueuePort {
  readonly jobs: QueuedJob[] = [];
  readonly removed: string[] = [];
  failAtIndex: number | null = null;
  /** Job ids whose removal should throw (simulated compensation outage). */
  readonly failRemove: Set<string> = new Set();
  /** When true, every remove() throws (whole compensation channel down). */
  failAllRemoves = false;

  async add(name: string, data: unknown, opts?: { jobId?: string }): Promise<void> {
    if (this.failAtIndex !== null && this.jobs.length === this.failAtIndex) {
      throw new Error("queue unavailable (simulated)");
    }
    this.jobs.push({ name, data: data as PayoutJobData, jobId: opts?.jobId ?? "" });
  }
  async remove(_name: string, jobId: string): Promise<void> {
    if (this.failAllRemoves || this.failRemove.has(jobId)) {
      throw new Error("queue.remove unavailable (simulated)");
    }
    this.removed.push(jobId);
    const i = this.jobs.findIndex((j) => j.jobId === jobId);
    if (i >= 0) this.jobs.splice(i, 1);
  }
}

/* ================================ fixtures =============================== */

function hexAddr(n: number): string {
  return "0x" + n.toString(16).padStart(40, "0");
}

const PRICES: Record<string, bigint> = {
  "USDT.BEP20": 100n, // $1.00
  "USDT.TRC20": 100n,
  BTC: 6_000_000n, // $60,000
  ETH: 300_000n, // $3,000
  LTC: 10_000n, // $100
};
const DECIMALS: Record<string, number> = {
  "USDT.BEP20": 6,
  "USDT.TRC20": 6,
  BTC: 8,
  ETH: 18,
  LTC: 8,
};

function canonicalAsset(currency: string, network: string): string {
  if (currency.includes(".")) return currency;
  if (network && network !== "MAINNET" && network !== currency) return `${currency}.${network}`;
  return currency;
}

/** A deliberately strict stand-in for the production capability table. */
function validateRecipient(r: { address: string; currency: string; network: string }): string | null {
  const id = canonicalAsset(r.currency, r.network);
  const known = new Set(["USDT.BEP20", "USDT.TRC20", "BTC", "ETH", "LTC"]);
  if (!known.has(id)) return "UNSUPPORTED_ROUTE";
  if (r.currency === "USDT.BEP20" && r.network !== "BEP20") return "NETWORK_MISMATCH";
  if (r.currency === "USDT.TRC20" && r.network !== "TRC20") return "NETWORK_MISMATCH";
  if (id === "USDT.BEP20" || id === "ETH") {
    return /^0x[0-9a-fA-F]{40}$/.test(r.address) ? null : "ADDRESS_INVALID";
  }
  if (id === "USDT.TRC20") {
    return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(r.address) ? null : "ADDRESS_INVALID";
  }
  if (id === "BTC") return /^(bc1|[13])[a-zA-HJ-NP-Z0-9]{20,60}$/.test(r.address) ? null : "ADDRESS_INVALID";
  if (id === "LTC") return /^(ltc1|[LM3])[a-zA-HJ-NP-Z0-9]{20,60}$/.test(r.address) ? null : "ADDRESS_INVALID";
  return "UNSUPPORTED_ROUTE";
}

function estimateDeps(opts: { delayMs?: number; gasFailure?: boolean } = {}) {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  return {
    async priceUsdCents(currency: string) {
      if (opts.delayMs) await sleep(opts.delayMs);
      const p = PRICES[currency];
      if (!p) throw new Error(`no price for ${currency}`);
      return p;
    },
    decimals(currency: string) {
      const d = DECIMALS[currency];
      if (d === undefined) throw new Error(`no decimals for ${currency}`);
      return d;
    },
    async gasUsdCents(input: { currency: string; network: string }) {
      if (opts.gasFailure) throw new Error("rpc down (simulated)");
      if (input.network === "BTC") return 40n;
      if (input.network === "TRC20") return 2n;
      return 5n;
    },
    async swapQuote() {
      return { liquidityUsdCents: 7n, expiresAt: "2026-11-30T00:02:00.000Z" };
    },
    validateRecipient,
    canonicalAsset,
    // Reference FX ₹80/USD: ₹10 = 12.5¢ -> 13¢ (rounds up).
    fxMicro: () => 80_000_000n,
    now: () => new Date("2026-11-30T00:01:00.000Z"),
    ttlSeconds: 60,
  };
}

function ids(): IdFactory {
  let b = 0;
  let i = 0;
  return { batch: () => `batch_${++b}`, item: () => `item_${++i}` };
}

const clock: Clock = { now: () => new Date("2026-11-30T00:01:00.000Z") };

function batchBody(n: number): PayoutBatchInput {
  return {
    fundingCurrency: "USDT.BEP20",
    recipients: Array.from({ length: n }, (_, i) => ({
      address: hexAddr(i + 1),
      amount: "1",
      currency: "USDT.BEP20",
      network: "BEP20",
    })),
  };
}

/* ============================== HTTP server ============================== */

interface HarnessOptions {
  balanceCents?: bigint;
  failAtIndex?: number | null;
  estimateDelayMs?: number;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString("utf8");
}

// undici refuses to `fetch` a set of "bad ports" (6000, 6665-6669, 10080, ...).
// This machine's ephemeral range is 1024-15000, so `listen(0)` can hand us one
// of them and the request dies with "bad port". Bind until we get a usable one.
const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
]);

async function listenPublic(server: ReturnType<typeof createServer>): Promise<number> {
  for (;;) {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    if (!BLOCKED_PORTS.has(port)) return port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function withServer(
  opts: HarnessOptions,
  fn: (ctx: {
    base: string;
    store: MemoryStore;
    balance: MemoryBalance;
    queue: MemoryQueue;
    service: PayoutsService;
    depot: ReturnType<typeof estimateDeps>;
  }) => Promise<void>,
): Promise<void> {
  const store = new MemoryStore();
  const idempotency = new MemoryIdempotency();
  const balance = new MemoryBalance(opts.balanceCents ?? 1_000_000n);
  const queue = new MemoryQueue();
  if (opts.failAtIndex !== undefined) queue.failAtIndex = opts.failAtIndex;
  const depot = estimateDeps({ delayMs: opts.estimateDelayMs });

  const service = new PayoutsService({
    estimate: depot,
    store,
    idempotency,
    balance,
    queue,
    clock,
    ids: ids(),
  });
  const controller = createPayoutsController({
    auth: async (req) => {
      const k = req.headers.get("x-api-key");
      if (k === MERCHANT_A) return { merchantId: "m1" };
      if (k === MERCHANT_B) return { merchantId: "m2" };
      return null;
    },
    service,
  });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const method = (req.method ?? "GET").toUpperCase();
      const headers = Object.fromEntries(
        Object.entries(req.headers).filter(([, v]) => typeof v === "string"),
      ) as Record<string, string>;
      const body = method === "GET" || method === "HEAD" ? undefined : await readBody(req);
      const webReq = new Request(url.toString(), { method, headers, body });

      let out: Response;
      if (method === "POST" && url.pathname === "/v1/payouts/estimate") {
        out = await controller.estimate(webReq);
      } else if (method === "POST" && url.pathname === "/v1/payouts/batch") {
        out = await controller.createBatch(webReq);
      } else if (method === "GET" && /^\/v1\/payouts\/[^/]+$/.test(url.pathname)) {
        out = await controller.getBatch(webReq, url.pathname.split("/").pop() ?? "");
      } else {
        out = new Response(JSON.stringify({ error: "NOT_FOUND" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }

      const text = await out.text();
      res.writeHead(out.status, {
        "content-type": out.headers.get("content-type") ?? "application/json",
      });
      res.end(text);
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "HARNESS_ERROR", message: (err as Error).message }));
    }
  });

  const port = await listenPublic(server);
  try {
    await fn({ base: `http://127.0.0.1:${port}`, store, balance, queue, service, depot });
  } finally {
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  }
}

type ApiResult = { status: number; json: any };

async function api(
  base: string,
  method: string,
  path: string,
  opts: { key?: string | null; body?: unknown; idem?: string } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (opts.key !== null) headers["x-api-key"] = opts.key ?? MERCHANT_A;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.idem) headers["idempotency-key"] = opts.idem;
  const res = await fetch(base + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

/* ================================= tests ================================= */

async function authAndEstimate(): Promise<void> {
  await withServer({}, async ({ base }) => {
    const noAuth = await api(base, "POST", "/v1/payouts/estimate", {
      key: null,
      body: batchBody(1),
    });
    eq("auth: missing key -> 401", noAuth.status, 401);
    eq("auth: error code", noAuth.json.error, "UNAUTHORIZED");

    const bad = await api(base, "POST", "/v1/payouts/estimate", {
      key: "wrong",
      body: batchBody(1),
    });
    eq("auth: unknown key -> 401", bad.status, 401);

    const est = await api(base, "POST", "/v1/payouts/estimate", { body: batchBody(1) });
    eq("estimate: 200", est.status, 200);
    eq("estimate: valid", est.json.valid, true);
    eq("estimate: principal is a string (bigint-safe)", est.json.principalUsdCents, "100");
    eq("estimate: flat fee Rs10 at Rs80/USD -> 13 cents", est.json.flatFeeUsdCents, "13");
    eq("estimate: gas itemised", est.json.networkGasUsdCents, "5");
    eq("estimate: total = principal+flat+gas", est.json.totalRequiredUsdCents, "118");
    eq("estimate: quote expiry", est.json.quoteExpiresAt, "2026-11-30T00:02:00.000Z");
    eq("estimate: line items = 5", est.json.lineItems.length, 5);
    check(
      "estimate: line items sum to total",
      est.json.lineItems.reduce((s: bigint, l: { amountUsdCents: string }) => s + BigInt(l.amountUsdCents), 0n) ===
        BigInt(est.json.totalRequiredUsdCents),
    );

    const invalid = await api(base, "POST", "/v1/payouts/estimate", {
      body: {
        fundingCurrency: "USDT.BEP20",
        recipients: [{ address: hexAddr(1), amount: "1", currency: "USDT", network: "ERC20" }],
      },
    });
    eq("estimate: unknown network -> 200 with valid=false", invalid.status, 200);
    eq("estimate: unknown network invalid", invalid.json.valid, false);
    check(
      "estimate: network error surfaced",
      invalid.json.errors.some((e: string) => e.startsWith("UNSUPPORTED_ROUTE")),
      JSON.stringify(invalid.json.errors),
    );

    const mismatch = await api(base, "POST", "/v1/payouts/estimate", {
      body: {
        fundingCurrency: "USDT.BEP20",
        recipients: [{ address: hexAddr(1), amount: "1", currency: "USDT.BEP20", network: "TRC20" }],
      },
    });
    check(
      "estimate: id/network mismatch rejected",
      mismatch.json.valid === false &&
        mismatch.json.errors.some((e: string) => e.startsWith("NETWORK_MISMATCH")),
      JSON.stringify(mismatch.json.errors),
    );

    const badAddr = await api(base, "POST", "/v1/payouts/estimate", {
      body: { fundingCurrency: "USDT.BEP20", recipients: [{ address: "Tbad", amount: "1", currency: "USDT.TRC20", network: "TRC20" }] },
    });
    check(
      "estimate: bad address rejected",
      badAddr.json.valid === false &&
        badAddr.json.errors.some((e: string) => e.startsWith("ADDRESS_INVALID")),
    );

    // Same symbol, different network: must be CROSS_CHAIN when the canonical
    // key differs. (`USDT` alone is not a network.)
    const route = await api(base, "POST", "/v1/payouts/estimate", {
      body: {
        fundingCurrency: "USDT.BEP20",
        recipients: [{ address: "T" + "1".repeat(33), amount: "1", currency: "USDT", network: "TRC20" }],
      },
    });
    eq("route: USDT.TRC20 vs USDT.BEP20 is CROSS_CHAIN", route.json.recipients[0].route, "CROSS_CHAIN");

    const gasDown = await (async () => {
      const depot = estimateDeps({ gasFailure: true });
      const svc = new PayoutsService({
        estimate: depot,
        store: new MemoryStore(),
        idempotency: new MemoryIdempotency(),
        balance: new MemoryBalance(1_000_000n),
        queue: new MemoryQueue(),
        clock,
        ids: ids(),
      });
      return svc.estimate("m1", batchBody(1));
    })();
    eq("estimate: gas oracle down -> invalid (no zero under-quote)", gasDown.valid, false);
    check(
      "estimate: gas error surfaced",
      gasDown.errors.some((e) => e.startsWith("GAS_ESTIMATE_UNAVAILABLE")),
    );
  });
}

async function idempotencyAndBalance(): Promise<void> {
  await withServer({}, async ({ base, store, queue, balance }) => {
    const missingKey = await api(base, "POST", "/v1/payouts/batch", { body: batchBody(2) });
    eq("batch: missing Idempotency-Key -> 400", missingKey.status, 400);
    eq("batch: error code", missingKey.json.error, "IDEMPOTENCY_KEY_REQUIRED");

    const shortKey = await api(base, "POST", "/v1/payouts/batch", {
      body: batchBody(2),
      idem: "short",
    });
    eq("batch: short key -> 400", shortKey.status, 400);

    const first = await api(base, "POST", "/v1/payouts/batch", {
      body: batchBody(2),
      idem: "idem_key_00000001",
    });
    eq("batch: first create -> 201", first.status, 201);
    eq("batch: status pending", first.json.status, "pending");
    eq("batch: two items", first.json.items.length, 2);
    eq("batch: item queued", first.json.items[0].status, "queued");
    eq("batch: not a replay", first.json.replayed, false);
    eq("batch: enqueued two jobs", queue.jobs.length, 2);
    eq("batch: balance reserved", balance.reserved, 236n);
    const batchId = first.json.id as string;

    const replay = await api(base, "POST", "/v1/payouts/batch", {
      body: batchBody(2),
      idem: "idem_key_00000001",
    });
    eq("batch: replay -> 200", replay.status, 200);
    eq("batch: replay flag", replay.json.replayed, true);
    eq("batch: replay returns the same batch", replay.json.id, batchId);
    eq("batch: replay enqueues nothing", queue.jobs.length, 2);
    eq("batch: store has one batch", store.batches.size, 1);

    const conflict = await api(base, "POST", "/v1/payouts/batch", {
      body: batchBody(3),
      idem: "idem_key_00000001",
    });
    eq("batch: same key, different body -> 409", conflict.status, 409);
    eq("batch: conflict code", conflict.json.error, "IDEMPOTENCY_CONFLICT");

    const other = await api(base, "GET", `/v1/payouts/${batchId}`, { key: MERCHANT_B });
    eq("status: other merchant -> 404", other.status, 404);
    eq("status: other merchant code", other.json.error, "BATCH_NOT_FOUND");

    const own = await api(base, "GET", `/v1/payouts/${batchId}`);
    eq("status: owner -> 200", own.status, 200);
    eq("status: owner sees the batch", own.json.id, batchId);

    const unknown = await api(base, "GET", "/v1/payouts/nope");
    eq("status: unknown -> 404", unknown.status, 404);
  });

  const poor = await withServer({ balanceCents: 100n }, async ({ base, queue, balance }) => {
    const res = await api(base, "POST", "/v1/payouts/batch", {
      body: batchBody(2),
      idem: "idem_key_00000002",
    });
    eq("balance: insufficient -> 402", res.status, 402);
    eq("balance: error code", res.json.error, "INSUFFICIENT_BALANCE");
    eq("balance: nothing enqueued", queue.jobs.length, 0);
    eq("balance: nothing reserved", balance.reserved, 0n);
  });
  void poor;

  // Two different keys, balance only covers one batch: exactly one may reserve.
  await withServer({ balanceCents: 236n, estimateDelayMs: 25 }, async ({ base, store }) => {
    const bodies = ["idem_key_00000003", "idem_key_00000004"];
    const results = await Promise.all(
      bodies.map((idem) => api(base, "POST", "/v1/payouts/batch", { body: batchBody(2), idem })),
    );
    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    eq("concurrency: one 201 and one 402", statuses.join(","), "201,402");
    eq("concurrency: only one batch persisted", store.batches.size, 1);
    check(
      "concurrency: the loser reports INSUFFICIENT_BALANCE",
      results.some((r) => r.status === 402 && r.json.error === "INSUFFICIENT_BALANCE"),
    );
  });

  // Same key concurrently: at most one creation, the other is in-progress (409).
  await withServer({ estimateDelayMs: 40 }, async ({ base, store, queue }) => {
    const results = await Promise.all([
      api(base, "POST", "/v1/payouts/batch", { body: batchBody(2), idem: "idem_key_00000005" }),
      api(base, "POST", "/v1/payouts/batch", { body: batchBody(2), idem: "idem_key_00000005" }),
    ]);
    const ok = results.filter((r) => r.status === 201).length;
    const blocked = results.filter((r) => r.status === 409);
    eq("same-key concurrency: exactly one 201", ok, 1);
    eq("same-key concurrency: exactly one 409", blocked.length, 1);
    check(
      "same-key concurrency: loser is IDEMPOTENCY_IN_PROGRESS",
      blocked.some((r) => r.json.error === "IDEMPOTENCY_IN_PROGRESS"),
      JSON.stringify(blocked.map((r) => r.json)),
    );
    eq("same-key concurrency: one batch", store.batches.size, 1);
    eq("same-key concurrency: one job per recipient", queue.jobs.length, 2);
  });
}

async function partialEnqueue(): Promise<void> {
  await withServer({ failAtIndex: 3 }, async ({ base, store, queue, balance }) => {
    const res = await api(base, "POST", "/v1/payouts/batch", {
      body: batchBody(10),
      idem: "idem_key_00000006",
    });
    eq("partial enqueue: 503", res.status, 503);
    eq("partial enqueue: error code", res.json.error, "ENQUEUE_PARTIAL");
    eq("partial enqueue: detail counts enqueued=3/10", res.json.details.enqueued, 3);
    eq("partial enqueue: compensation removed exactly 3", queue.removed.length, 3);
    eq("partial enqueue: queue is empty (nothing live)", queue.jobs.length, 0);
    eq("partial enqueue: reservation released", balance.reserved, 0n);
    const id = res.json.details.batchId as string;
    const batch = store.batches.get(id);
    eq("partial enqueue: batch marked rejected", batch?.status, "rejected");
  });
}

async function limits(): Promise<void> {
  for (const n of [1, 10, 50, 100, 250, 500]) {
    await withServer({ balanceCents: 1_000_000n }, async ({ base, queue, balance }) => {
      const res = await api(base, "POST", "/v1/payouts/batch", {
        body: batchBody(n),
        idem: `idem_size_${n}_000000`,
      });
      eq(`limit ${n}: 201`, res.status, 201);
      eq(`limit ${n}: item count`, res.json.items.length, n);
      eq(`limit ${n}: one job per recipient`, queue.jobs.length, n);
      eq(`limit ${n}: flat fee = 13 × n`, res.json.receipt.flatFeeUsdCents, String(13 * n));
      eq(`limit ${n}: reservation = 118 × n`, balance.reserved, 118n * BigInt(n));
    });
  }
  for (const n of [501, 1000]) {
    await withServer({ balanceCents: 100_000_000n }, async ({ base, queue }) => {
      const res = await api(base, "POST", "/v1/payouts/batch", {
        body: batchBody(n),
        idem: `idem_size_${n}_000000`,
      });
      eq(`limit ${n}: rejected 422`, res.status, 422);
      check(
        `limit ${n}: TOO_MANY_RECIPIENTS`,
        res.json.details.errors.includes("TOO_MANY_RECIPIENTS"),
        JSON.stringify(res.json.details),
      );
      eq(`limit ${n}: nothing enqueued`, queue.jobs.length, 0);
    });
  }
}

/* --------------------------- fingerprint regression ---------------------- */

function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fingerprint(): void {
  eq("fingerprint: SHA-256 is 64 hex chars (256-bit)", hashInput(batchBody(1)).length, 64);

  const build = (address: string): PayoutBatchInput => ({
    fundingCurrency: "USDT.BEP20",
    recipients: [{ address, amount: "1", currency: "USDT.BEP20", network: "BEP20" }],
  });

  // Demonstrate the old 32-bit space actually collides on *different* payloads,
  // then show SHA-256 does not for the same two payloads. (A fixed-length hex
  // suffix is injective under FNV-1a, which is why the old hash looked fine on
  // sequential test data — real addresses have variable length.)
  const rnd = mulberry32(0x1a2b3c4d);
  const hex = "0123456789abcdef";
  const seen = new Map<number, string>();
  let collision: [PayoutBatchInput, PayoutBatchInput] | null = null;
  for (let i = 0; i < 300_000 && !collision; i++) {
    let address = `0x${i.toString(16)}z`;
    const n = 1 + Math.floor(rnd() * 16);
    for (let j = 0; j < n; j++) address += hex[Math.floor(rnd() * 16)];
    const h = fnv1a32(JSON.stringify(build(address)));
    const prev = seen.get(h);
    if (prev) collision = [build(prev), build(address)];
    else seen.set(h, address);
  }
  check("fingerprint: 32-bit FNV-1a collision reproduced", collision !== null);
  if (collision) {
    const [a, b] = collision;
    eq("fingerprint: the colliding payloads are different", JSON.stringify(a) === JSON.stringify(b), false);
    check("fingerprint: SHA-256 does not collide", hashInput(a) !== hashInput(b));
  }
}

/* ------------------------------- worker races ---------------------------- */

async function workerRaces(): Promise<void> {
  const batchId = "wb1";
  const itemId = "wi1";
  const store = new MemoryStore();
  await store.create({
    id: batchId,
    merchantId: "m1",
    fundingCurrency: "USDT.BEP20",
    idempotencyKey: "k",
    status: "pending",
    recipientCount: 1,
    receipt: {
      version: "1.0",
      valid: true,
      errors: [],
      warnings: [],
      fundingCurrency: "USDT.BEP20",
      recipientCount: 1,
      principalUsdCents: 100n,
      flatFeeInrPaise: 1000n,
      fxMicro: 80_000_000n,
      flatFeeUsdCents: 13n,
      networkGasUsdCents: 5n,
      swapPartnerFeeUsdCents: 0n,
      liquidityUsdCents: 0n,
      totalRequiredUsdCents: 118n,
      recipients: [],
      lineItems: [],
      quoteExpiresAt: "2026-11-30T00:02:00.000Z",
    },
    items: [
      {
        id: itemId,
        batchId,
        index: 0,
        address: hexAddr(1),
        amount: "1",
        currency: "USDT.BEP20",
        network: "BEP20",
        amountUsdCents: 100n,
        status: "queued",
        attempts: 0,
        updatedAt: "2026-11-30T00:01:00.000Z",
      },
    ],
    createdAt: "2026-11-30T00:01:00.000Z",
    updatedAt: "2026-11-30T00:01:00.000Z",
  });

  const job: PayoutJobData = {
    batchId,
    itemId,
    fundingCurrency: "USDT.BEP20",
    recipient: { address: hexAddr(1), amount: "1", currency: "USDT.BEP20", network: "BEP20" },
    amountUsdCents: "100",
  };

  let calls = 0;
  const executor: PayoutExecutor = {
    async execute(_req: PayoutExecuteRequest) {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return { status: "confirming", txHash: "0xdeadbeef" };
    },
  };
  const deps = { store, executor, clock };

  await Promise.all([processPayoutJob(job, deps), processPayoutJob(job, deps)]);
  eq("worker race: executor called exactly once", calls, 1);
  const afterRace = await store.get(batchId);
  eq("worker race: item confirming", afterRace?.items[0].status, "confirming");
  eq("worker race: attempts incremented once", afterRace?.items[0].attempts, 1);
  eq("worker race: batch processing", afterRace?.status, "processing");

  // A duplicate delivery after the tx is broadcast must not re-execute.
  await processPayoutJob(job, deps);
  eq("worker race: duplicate after broadcast is a no-op", calls, 1);
}

async function confirmFlow(): Promise<void> {
  const batchId = "cb1";
  const itemId = "ci1";
  const store = new MemoryStore();
  await store.create({
    id: batchId,
    merchantId: "m1",
    fundingCurrency: "USDT.BEP20",
    idempotencyKey: "k2",
    status: "processing",
    recipientCount: 1,
    receipt: {
      version: "1.0",
      valid: true,
      errors: [],
      warnings: [],
      fundingCurrency: "USDT.BEP20",
      recipientCount: 1,
      principalUsdCents: 100n,
      flatFeeInrPaise: 1000n,
      fxMicro: 80_000_000n,
      flatFeeUsdCents: 13n,
      networkGasUsdCents: 5n,
      swapPartnerFeeUsdCents: 0n,
      liquidityUsdCents: 0n,
      totalRequiredUsdCents: 118n,
      recipients: [],
      lineItems: [],
      quoteExpiresAt: "",
    },
    items: [
      {
        id: itemId,
        batchId,
        index: 0,
        address: hexAddr(1),
        amount: "1",
        currency: "USDT.BEP20",
        network: "BEP20",
        amountUsdCents: 100n,
        status: "confirming",
        txHash: "0xabc",
        attempts: 1,
        updatedAt: "2026-11-30T00:01:00.000Z",
      },
    ],
    createdAt: "2026-11-30T00:01:00.000Z",
    updatedAt: "2026-11-30T00:01:00.000Z",
  });
  const job: PayoutJobData = {
    batchId,
    itemId,
    fundingCurrency: "USDT.BEP20",
    recipient: { address: hexAddr(1), amount: "1", currency: "USDT.BEP20", network: "BEP20" },
    amountUsdCents: "100",
  };
  const executor: PayoutExecutor = {
    async execute(_req, existing) {
      return existing?.txHash
        ? { status: "completed", txHash: existing.txHash }
        : { status: "confirming", txHash: "0xnew" };
    },
  };
  const outcome = await confirmPayoutItem(job, { store, executor, clock });
  eq("confirm: returns completed", outcome, "completed");
  const b = await store.get(batchId);
  eq("confirm: item completed", b?.items[0].status, "completed");
  eq("confirm: batch completed", b?.status, "completed");

  // Transient failure: item returns to the queue with no tx hash (double-send
  // risk if the first attempt actually broadcast — see the audit doc).
  const store2 = new MemoryStore();
  await store2.create({
    ...(await store.get(batchId))!,
    id: "wb2",
    items: [
      {
        id: "wi2",
        batchId: "wb2",
        index: 0,
        address: hexAddr(1),
        amount: "1",
        currency: "USDT.BEP20",
        network: "BEP20",
        amountUsdCents: 100n,
        status: "queued",
        attempts: 0,
        updatedAt: "2026-11-30T00:01:00.000Z",
      },
    ],
  });
  const transientExecutor: PayoutExecutor = {
    async execute() {
      throw new TransientPayoutError("provider response lost");
    },
  };
  const job2: PayoutJobData = { ...job, batchId: "wb2", itemId: "wi2" };
  let threw = false;
  try {
    await processPayoutJob(job2, { store: store2, executor: transientExecutor, clock });
  } catch {
    threw = true;
  }
  check("transient: re-thrown for the queue", threw);
  const b2 = await store2.get("wb2");
  eq("transient: item back to queued", b2?.items[0].status, "queued");
  eq("transient: no tx hash persisted", b2?.items[0].txHash, undefined);
  check(
    "transient: lost-response double-send risk is real (documented)",
    b2?.items[0].status === "queued" && b2?.items[0].txHash === undefined,
  );
}

/* --------------------------- round 2 safety ------------------------------ */

function makeBatchRecord(batchId: string, itemId: string, status: PayoutStatus = "queued"): PayoutBatchRecord {
  return {
    id: batchId,
    merchantId: "m1",
    fundingCurrency: "USDT.BEP20",
    idempotencyKey: "k",
    status: "pending",
    recipientCount: 1,
    receipt: {
      version: "1.0",
      valid: true,
      errors: [],
      warnings: [],
      fundingCurrency: "USDT.BEP20",
      recipientCount: 1,
      principalUsdCents: 100n,
      flatFeeInrPaise: 1000n,
      fxMicro: 80_000_000n,
      flatFeeUsdCents: 13n,
      networkGasUsdCents: 5n,
      swapPartnerFeeUsdCents: 0n,
      liquidityUsdCents: 0n,
      totalRequiredUsdCents: 118n,
      recipients: [],
      lineItems: [],
      quoteExpiresAt: "2026-11-30T00:02:00.000Z",
    },
    items: [
      {
        id: itemId,
        batchId,
        index: 0,
        address: hexAddr(1),
        amount: "1",
        currency: "USDT.BEP20",
        network: "BEP20",
        amountUsdCents: 100n,
        status,
        attempts: 0,
        updatedAt: "2026-11-30T00:01:00.000Z",
      },
    ],
    createdAt: "2026-11-30T00:01:00.000Z",
    updatedAt: "2026-11-30T00:01:00.000Z",
  };
}

async function safetyFailSafe(): Promise<void> {
  // (a) No atomic reservation port -> refuse before any state is written.
  const noReserve: BalanceReader = { async availableUsdCents() { return 1_000_000n; } };
  const store1 = new MemoryStore();
  const svc1 = new PayoutsService({
    estimate: estimateDeps(),
    store: store1,
    idempotency: new MemoryIdempotency(),
    balance: noReserve,
    queue: new MemoryQueue(),
    clock,
    ids: ids(),
  });
  let e1: any;
  try {
    await svc1.createBatch("m1", batchBody(1), "idem_safety_0001");
  } catch (e) {
    e1 = e;
  }
  eq("safety: missing reserve -> SAFETY_DEPENDENCY_UNAVAILABLE", e1?.code, "SAFETY_DEPENDENCY_UNAVAILABLE");
  eq("safety: missing reserve is a 500", e1?.status, 500);
  check(
    "safety: response names balance.reserveUsdCents",
    Array.isArray(e1?.details?.missing) && e1.details.missing.includes("balance.reserveUsdCents"),
  );
  eq("safety: no batch persisted", store1.batches.size, 0);

  // (b) Atomic reserve present but no queue compensation port -> refuse.
  const noRemoveQueue: QueuePort = { async add() {} };
  const svc2 = new PayoutsService({
    estimate: estimateDeps(),
    store: new MemoryStore(),
    idempotency: new MemoryIdempotency(),
    balance: new MemoryBalance(1_000_000n),
    queue: noRemoveQueue,
    clock,
    ids: ids(),
  });
  let e2: any;
  try {
    await svc2.createBatch("m1", batchBody(1), "idem_safety_0002");
  } catch (e) {
    e2 = e;
  }
  eq("safety: missing queue.remove -> SAFETY_DEPENDENCY_UNAVAILABLE", e2?.code, "SAFETY_DEPENDENCY_UNAVAILABLE");
  check("safety: response names queue.remove", e2?.details?.missing?.includes("queue.remove"));

  // (c) best_effort remains an explicit, documented opt-out for old fakes.
  const svc3 = new PayoutsService({
    estimate: estimateDeps(),
    store: new MemoryStore(),
    idempotency: new MemoryIdempotency(),
    balance: noReserve,
    queue: new MemoryQueue(),
    clock,
    ids: ids(),
    safety: "best_effort",
  });
  const legacy = await svc3.createBatch("m1", batchBody(1), "idem_safety_0003");
  eq("safety: best_effort read-check path still works", legacy.batch.items.length, 1);

  // (d) Worker without an atomic claim -> SafetyError, executor never called.
  let execCalls = 0;
  const executor: PayoutExecutor = {
    async execute() {
      execCalls++;
      return { status: "completed" };
    },
  };
  const minimalStore: BatchStore = {
    async create() {},
    async get() {
      return null;
    },
    async updateItem() {},
    async updateBatch() {},
  };
  let we: unknown;
  try {
    await processPayoutJob(
      {
        batchId: "b",
        itemId: "i",
        fundingCurrency: "USDT.BEP20",
        recipient: { address: hexAddr(1), amount: "1", currency: "USDT.BEP20", network: "BEP20" },
        amountUsdCents: "100",
      },
      { store: minimalStore, executor, clock },
    );
  } catch (e) {
    we = e;
  }
  check("safety: worker without claimItem fails closed", we instanceof SafetyError);
  eq("safety: worker did not execute", execCalls, 0);
}

async function compensationFailure(): Promise<void> {
  // Enqueue fails at item 3, and the compensation channel itself is down: the
  // caller must learn which jobs may still be live, the batch is rejected, the
  // reservation is released, and those orphan jobs can never move money.
  await withServer({ failAtIndex: 3 }, async ({ base, store, queue, balance }) => {
    queue.failAllRemoves = true;
    const res = await api(base, "POST", "/v1/payouts/batch", {
      body: batchBody(10),
      idem: "idem_compfail_0001",
    });
    eq("compensation failure: still 503", res.status, 503);
    eq("compensation failure: error code", res.json.error, "ENQUEUE_PARTIAL");
    eq("compensation failure: removed = 0", res.json.details.removed, 0);
    eq("compensation failure: all 3 live jobs reported", res.json.details.compensationFailures.length, 3);
    eq("compensation failure: orphan jobs still queued", queue.jobs.length, 3);
    eq("compensation failure: reservation released", balance.reserved, 0n);
    const id = res.json.details.batchId as string;
    eq("compensation failure: batch marked rejected", store.batches.get(id)?.status, "rejected");

    // Orphan job must be a no-op because the batch is rejected.
    let execCalls = 0;
    const executor: PayoutExecutor = {
      async execute() {
        execCalls++;
        return { status: "completed", txHash: "0xshouldnot" };
      },
    };
    await processPayoutJob(queue.jobs[0].data, { store, executor, clock });
    eq("compensation failure: orphan job did not execute", execCalls, 0);
  });
}

async function uncertainOutcome(): Promise<void> {
  const batchId = "ub1";
  const itemId = "ui1";
  const store = new MemoryStore();
  await store.create(makeBatchRecord(batchId, itemId));

  const job: PayoutJobData = {
    batchId,
    itemId,
    fundingCurrency: "USDT.BEP20",
    recipient: { address: hexAddr(1), amount: "1", currency: "USDT.BEP20", network: "BEP20" },
    amountUsdCents: "100",
  };

  let calls = 0;
  const executor: PayoutExecutor = {
    async execute() {
      calls++;
      // Accepted by the provider, reply lost (providerRef unknown to us).
      throw new PayoutUncertainError("PROVIDER_RESPONSE_LOST", "no response after send");
    },
  };

  let threw = false;
  try {
    await processPayoutJob(job, { store, executor, clock });
  } catch {
    threw = true;
  }
  eq("uncertain: worker does not rethrow (no auto-retry)", threw, false);
  const b = await store.get(batchId);
  eq("uncertain: item parked as uncertain", b?.items[0].status, "uncertain");
  eq("uncertain: batch not finalised (stays processing)", b?.status, "processing");

  // A redelivery must not re-execute an uncertain item.
  await processPayoutJob(job, { store, executor, clock });
  eq("uncertain: redelivery does not re-execute", calls, 1);

  // When the caller *does* learn a provider ref, it is preserved for reconcile.
  const store2 = new MemoryStore();
  await store2.create(makeBatchRecord("ub2", "ui2"));
  const withRef: PayoutExecutor = {
    async execute() {
      throw new PayoutUncertainError("PROVIDER_RESPONSE_LOST", "ref known", "changenow_abc");
    },
  };
  await processPayoutJob(
    { ...job, batchId: "ub2", itemId: "ui2" },
    { store: store2, executor: withRef, clock },
  );
  eq("uncertain: providerRef preserved for reconciliation", (await store2.get("ub2"))?.items[0].providerRef, "changenow_abc");
}

async function main(): Promise<void> {
  console.log("\n── auth + estimate ──");
  await authAndEstimate();
  console.log("\n── idempotency + balance ──");
  await idempotencyAndBalance();
  console.log("\n── partial enqueue ──");
  await partialEnqueue();
  console.log("\n── safety fail-safe ──");
  await safetyFailSafe();
  console.log("\n── compensation failure ──");
  await compensationFailure();
  console.log("\n── lost provider response ──");
  await uncertainOutcome();
  console.log("\n── recipient limits ──");
  await limits();
  console.log("\n── fingerprint ──");
  fingerprint();
  console.log("\n── worker races ──");
  await workerRaces();
  console.log("\n── confirmation ──");
  await confirmFlow();

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();