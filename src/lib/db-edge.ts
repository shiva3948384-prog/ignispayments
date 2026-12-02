// Prisma-compatible data layer backed by Supabase PostgREST.
//
// Cloudflare Workers cannot run Prisma's native query engine, so when the app is
// deployed to the edge (`IGNIS_EDGE=1`) `src/lib/db.ts` swaps the real Prisma
// client for the shim built here. It implements the subset of the Prisma Client
// API this codebase actually uses, translating each call into PostgREST HTTP
// requests so no call site has to change.
//
// Behaviour intentionally mirrors Prisma-on-Postgres:
//   * `id` is a client-generated cuid-like string (the column has no DB default)
//   * `createdAt` / `updatedAt` are written explicitly (updatedAt has no default)
//   * timestamps are stored as naive UTC (`timestamp(3)`) and read back as Date
//   * `include` / `select` with relations are resolved with follow-up queries
//     (PostgREST has no nested writes and aggregates are disabled on Supabase)
//
// Unsupported on purpose: relation *filters* (e.g. `sweeps: { none: {} }`) and
// nested writes. Those only appear in the watcher, which never runs on the edge.

import { restCall, rpcCall, RestError } from "./rest";

export class UnsupportedQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedQueryError";
  }
}

export type ModelName =
  | "Merchant"
  | "ApiKey"
  | "Payment"
  | "Counter"
  | "WebhookDelivery"
  | "SweepDestination"
  | "Sweep"
  | "Setting"
  | "Withdrawal"
  | "Refund"
  | "PaymentLink"
  | "Session"
  | "SecurityEvent";

// Scalar columns per model (from the generated Postgres schema).
const COLUMNS: Record<ModelName, string[]> = {
  Merchant: ["id", "email", "passwordHash", "name", "webhookSecret", "feeMode", "toleranceUsd", "payoutAddress", "autoWithdraw", "emailVerified", "verifyTokenHash", "verifyTokenExpiresAt", "twoFactorSecret", "twoFactorEnabled", "twoFactorRecovery", "createdAt"],
  ApiKey: [
    "id",
    "merchantId",
    "label",
    "keyHash",
    "keyLast4",
    "revoked",
    "createdAt",
    "lastUsedAt",
  ],
  Payment: [
    "id",
    "merchantId",
    "orderId",
    "currencyId",
    "symbol",
    "network",
    "decimals",
    "amount",
    "amountReceived",
    "baseAmount",
    "feeAmount",
    "networkFee",
    "toleranceAmount",
    "netAmount",
    "feeMode",
    "payoutAddress",
    "settledAt",
    "sweepTxid",
    "settleClaimAt",
    "address",
    "derivationIndex",
    "status",
    "confirmations",
    "txid",
    "detectedHeight",
    "lastCheckedAt",
    "callbackUrl",
    "successUrl",
    "description",
    "cancelUrl",
    "partiallyPaidUrl",
    "refundAddress",
    "refundedAmount",
    "cancelledAt",
    "provider",
    "providerRef",
    "providerStatus",
    "providerToAmount",
    "payinCurrencyId",
    "payinSymbol",
    "payinNetwork",
    "payinAddress",
    "payinAmount",
    "payinExtraId",
    "payinDecimals",
    "quoteExpiresAt",
    "expiresAt",
    "createdAt",
    "updatedAt",
  ],
  Counter: ["key", "value"],
  WebhookDelivery: [
    "id",
    "merchantId",
    "paymentId",
    "event",
    "url",
    "payload",
    "status",
    "attempts",
    "maxAttempts",
    "responseStatus",
    "error",
    "nextAttemptAt",
    "deliveredAt",
    "createdAt",
    "updatedAt",
  ],
  SweepDestination: ["id", "merchantId", "chainKey", "address", "createdAt", "updatedAt"],
  Sweep: [
    "id",
    "merchantId",
    "paymentId",
    "currencyId",
    "chainKey",
    "fromAddress",
    "toAddress",
    "amount",
    "feeAmount",
    "status",
    "txid",
    "error",
    "createdAt",
    "updatedAt",
  ],
  Setting: ["key", "value", "updatedAt"],
  Withdrawal: [
    "id",
    "merchantId",
    "amount",
    "address",
    "currencyId",
    "network",
    "provider",
    "providerRef",
    "payinAddress",
    "payinAmount",
    "quotedAmount",
    "quoteExpiresAt",
    "depositTxid",
    "status",
    "txid",
    "note",
    "createdAt",
    "processedAt",
  ],
  Refund: [
    "id",
    "merchantId",
    "paymentId",
    "amount",
    "address",
    "status",
    "txid",
    "reason",
    "createdAt",
    "updatedAt",
    "processedAt",
  ],
  PaymentLink: [
    "id",
    "merchantId",
    "amount",
    "title",
    "description",
    "currency",
    "successUrl",
    "cancelUrl",
    "callbackUrl",
    "active",
    "createdAt",
    "updatedAt",
  ],
  Session: [
    "id",
    "merchantId",
    "createdAt",
    "lastSeenAt",
    "expiresAt",
    "revokedAt",
    "userAgent",
    "ipHash",
  ],
  SecurityEvent: [
    "id",
    "merchantId",
    "type",
    "ipHash",
    "userAgent",
    "detail",
    "createdAt",
  ],
};

const DATE_COLUMNS: Record<ModelName, string[]> = {
  Merchant: ["createdAt", "verifyTokenExpiresAt"],
  ApiKey: ["createdAt", "lastUsedAt"],
  Payment: ["lastCheckedAt", "expiresAt", "createdAt", "updatedAt", "settledAt", "settleClaimAt", "cancelledAt"],
  Counter: [],
  WebhookDelivery: ["nextAttemptAt", "deliveredAt", "createdAt", "updatedAt"],
  SweepDestination: ["createdAt", "updatedAt"],
  Sweep: ["createdAt", "updatedAt"],
  Setting: ["updatedAt"],
  Withdrawal: ["createdAt", "processedAt"],
  Refund: ["createdAt", "updatedAt", "processedAt"],
  PaymentLink: ["createdAt", "updatedAt"],
  Session: ["createdAt", "lastSeenAt", "expiresAt", "revokedAt"],
  SecurityEvent: ["createdAt"],
};

const HAS_CREATED_AT: Record<ModelName, boolean> = {
  Merchant: true,
  ApiKey: true,
  Payment: true,
  Counter: false,
  WebhookDelivery: true,
  SweepDestination: true,
  Sweep: true,
  Setting: false,
  Withdrawal: true,
  Refund: true,
  PaymentLink: true,
  Session: true,
  SecurityEvent: true,
};

const HAS_UPDATED_AT: Record<ModelName, boolean> = {
  Merchant: false,
  ApiKey: false,
  Payment: true,
  Counter: false,
  WebhookDelivery: true,
  SweepDestination: true,
  Sweep: true,
  Setting: true,
  Withdrawal: false,
  Refund: true,
  PaymentLink: true,
  Session: false,
  SecurityEvent: false,
};

type Relation = {
  model: ModelName;
  localField: string;
  foreignField: string;
  many: boolean;
};

const RELATIONS: Partial<Record<ModelName, Record<string, Relation>>> = {
  Merchant: {
    apiKeys: { model: "ApiKey", localField: "id", foreignField: "merchantId", many: true },
    payments: { model: "Payment", localField: "id", foreignField: "merchantId", many: true },
    sweeps: { model: "Sweep", localField: "id", foreignField: "merchantId", many: true },
    sweepDestinations: {
      model: "SweepDestination",
      localField: "id",
      foreignField: "merchantId",
      many: true,
    },
    webhookDeliveries: {
      model: "WebhookDelivery",
      localField: "id",
      foreignField: "merchantId",
      many: true,
    },
    withdrawals: {
      model: "Withdrawal",
      localField: "id",
      foreignField: "merchantId",
      many: true,
    },
    refunds: { model: "Refund", localField: "id", foreignField: "merchantId", many: true },
    paymentLinks: {
      model: "PaymentLink",
      localField: "id",
      foreignField: "merchantId",
      many: true,
    },
    sessions: { model: "Session", localField: "id", foreignField: "merchantId", many: true },
    securityEvents: {
      model: "SecurityEvent",
      localField: "id",
      foreignField: "merchantId",
      many: true,
    },
  },
  ApiKey: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
  },
  Payment: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
    sweeps: { model: "Sweep", localField: "id", foreignField: "paymentId", many: true },
    refunds: { model: "Refund", localField: "id", foreignField: "paymentId", many: true },
  },
  WebhookDelivery: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
    payment: { model: "Payment", localField: "paymentId", foreignField: "id", many: false },
  },
  SweepDestination: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
  },
  Sweep: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
    payment: { model: "Payment", localField: "paymentId", foreignField: "id", many: false },
  },
  Setting: {},
  Withdrawal: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
  },
  Refund: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
    payment: { model: "Payment", localField: "paymentId", foreignField: "id", many: false },
  },
  PaymentLink: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
  },
  Session: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
  },
  SecurityEvent: {
    merchant: { model: "Merchant", localField: "merchantId", foreignField: "id", many: false },
  },
};

// ---------------------------------------------------------------------------
// primitives
// ---------------------------------------------------------------------------

/** cuid-like unique id. ~25 chars, URL-safe. */
function newId(): string {
  const rnd = new Uint8Array(12);
  crypto.getRandomValues(rnd);
  let hex = "";
  for (const b of rnd) hex += b.toString(16).padStart(2, "0");
  return `c${Date.now().toString(36)}${hex}`;
}

/** Date -> naive UTC string, matching how the `timestamp(3)` columns are stored. */
function toDbDate(d: Date): string {
  return d.toISOString().replace(/Z$/, "");
}

/** Stored timestamp (naive UTC) -> Date. PostgREST returns no timezone suffix. */
function fromDbDate(value: string): Date {
  return new Date(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
}

function normalizeRow(model: ModelName, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const col of DATE_COLUMNS[model]) {
    const v = out[col];
    if (typeof v === "string" && v) out[col] = fromDbDate(v);
  }
  return out;
}

function parseTotal(contentRange: string | null): number {
  if (!contentRange) return 0;
  const after = contentRange.split("/")[1];
  if (!after || after === "*") return 0;
  const n = Number(after);
  return Number.isFinite(n) ? n : 0;
}

function first<T>(value: T | T[]): T {
  return Array.isArray(value) ? value[0] : value;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

// ---------------------------------------------------------------------------
// query building
// ---------------------------------------------------------------------------

function encodeValue(v: unknown): string {
  if (v instanceof Date) return toDbDate(v);
  return String(v);
}

function inList(values: unknown[]): string {
  return `(${values.map((v) => encodeURIComponent(encodeValue(v))).join(",")})`;
}

/** Translate a Prisma `where` object into PostgREST filter expressions. */
function buildFilters(model: ModelName, where: Record<string, unknown> | undefined): string[] {
  const parts: string[] = [];
  if (!where) return parts;
  const cols = new Set(COLUMNS[model]);

  for (const [key, raw] of Object.entries(where)) {
    if (raw === undefined) continue;
    const v = raw as Record<string, unknown> | unknown;

    if (!cols.has(key)) {
      // A key that is not a column is either a compound-unique selector
      // (e.g. `merchantId_chainKey`) or a relation filter.
      if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)) {
        const subKeys = Object.keys(v as object);
        if (subKeys.length > 0 && subKeys.every((k) => cols.has(k))) {
          for (const k of subKeys) {
            parts.push(`${k}=eq.${encodeURIComponent(encodeValue((v as Record<string, unknown>)[k]))}`);
          }
          continue;
        }
      }
      throw new UnsupportedQueryError(
        `Edge data layer does not support filtering on "${key}" for ${model}.`,
      );
    }

    if (v === null) {
      parts.push(`${key}=is.null`);
      continue;
    }
    if (typeof v !== "object" || v instanceof Date) {
      parts.push(`${key}=eq.${encodeURIComponent(encodeValue(v))}`);
      continue;
    }

    for (const [op, ov] of Object.entries(v as Record<string, unknown>)) {
      switch (op) {
        case "equals":
          parts.push(`${key}=eq.${encodeURIComponent(encodeValue(ov))}`);
          break;
        case "in":
          parts.push(`${key}=in.${inList((ov as unknown[]) ?? [])}`);
          break;
        case "notIn":
          parts.push(`${key}=not.in.${inList((ov as unknown[]) ?? [])}`);
          break;
        case "lt":
        case "lte":
        case "gt":
        case "gte":
          parts.push(`${key}=${op}.${encodeURIComponent(encodeValue(ov))}`);
          break;
        case "not":
          if (ov === null) parts.push(`${key}=not.is.null`);
          else if (ov && typeof ov === "object" && "in" in (ov as object)) {
            parts.push(`${key}=not.in.${inList(((ov as Record<string, unknown>).in as unknown[]) ?? [])}`);
          } else if (ov && typeof ov === "object" && "equals" in (ov as object)) {
            parts.push(`${key}=not.eq.${encodeURIComponent(encodeValue((ov as Record<string, unknown>).equals))}`);
          } else {
            parts.push(`${key}=not.eq.${encodeURIComponent(encodeValue(ov))}`);
          }
          break;
        case "contains":
          parts.push(`${key}=ilike.${encodeURIComponent(`%${String(ov)}%`)}`);
          break;
        case "startsWith":
          parts.push(`${key}=ilike.${encodeURIComponent(`${String(ov)}%`)}`);
          break;
        case "endsWith":
          parts.push(`${key}=ilike.${encodeURIComponent(`%${String(ov)}`)}`);
          break;
        default:
          throw new UnsupportedQueryError(
            `Edge data layer does not support the "${op}" filter on ${model}.${key}.`,
          );
      }
    }
  }

  return parts;
}

function orderParam(orderBy: unknown): string {
  const arr = Array.isArray(orderBy) ? orderBy : [orderBy];
  const parts: string[] = [];
  for (const o of arr) {
    for (const [k, dir] of Object.entries((o as Record<string, unknown>) ?? {})) {
      parts.push(`${k}.${dir === "desc" ? "desc" : "asc"}`);
    }
  }
  return parts.join(",");
}

function project(row: Record<string, unknown>, select: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(select)) out[key] = row[key];
  return out;
}

// ---------------------------------------------------------------------------
// relation resolution
// ---------------------------------------------------------------------------

function collectRelations(
  model: ModelName,
  select: Record<string, unknown> | undefined,
  include: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const src of [select, include]) {
    if (!src) continue;
    for (const [key, value] of Object.entries(src)) {
      if (key === "_count" || RELATIONS[model]?.[key]) out[key] = value;
    }
  }
  return out;
}

async function attachRelations(
  model: ModelName,
  rows: Record<string, unknown>[],
  relations: Record<string, unknown>,
): Promise<void> {
  for (const [name, rawSpec] of Object.entries(relations)) {
    if (name === "_count") {
      await attachCounts(model, rows, rawSpec as { select?: Record<string, unknown> });
      continue;
    }
    const rel = RELATIONS[model]?.[name];
    if (!rel) continue;
    const spec = (rawSpec ?? {}) as {
      select?: Record<string, unknown>;
      where?: Record<string, unknown>;
      orderBy?: unknown;
      take?: number;
    };

    const localValues = unique(
      rows.map((r) => r[rel.localField]).filter((v) => v !== null && v !== undefined) as string[],
    );

    if (localValues.length === 0) {
      for (const r of rows) r[name] = rel.many ? [] : null;
      continue;
    }

    // Child columns: the requested scalars plus the join key (so we can map).
    const requestedSelect = spec.select;
    const childCols = requestedSelect
      ? unique([
          ...Object.keys(requestedSelect).filter((k) => COLUMNS[rel.model].includes(k)),
          rel.foreignField,
        ])
      : null;

    const childArgs: Record<string, unknown> = {
      where: { ...(spec.where ?? {}), [rel.foreignField]: { in: localValues } },
    };
    if (childCols) childArgs.select = Object.fromEntries(childCols.map((c) => [c, true]));
    if (spec.orderBy) childArgs.orderBy = spec.orderBy;
    // NOTE: no per-parent `take` on the wire — PostgREST limits globally, not per
    // parent. We fetch the (ordered) children and slice per parent below.

    const children = await readRows(rel.model, childArgs);
    const finish = (child: Record<string, unknown>): Record<string, unknown> =>
      requestedSelect ? project(child, requestedSelect) : child;

    if (rel.many) {
      const byParent = new Map<string, Record<string, unknown>[]>();
      for (const c of children) {
        const key = String(c[rel.foreignField]);
        const arr = byParent.get(key) ?? [];
        arr.push(c);
        byParent.set(key, arr);
      }
      for (const r of rows) {
        const arr = byParent.get(String(r[rel.localField])) ?? [];
        r[name] = (spec.take ? arr.slice(0, spec.take) : arr).map(finish);
      }
    } else {
      const byId = new Map<string, Record<string, unknown>>();
      for (const c of children) byId.set(String(c[rel.foreignField]), c);
      for (const r of rows) {
        const key = r[rel.localField];
        const child = key === null || key === undefined ? undefined : byId.get(String(key));
        r[name] = child ? finish(child) : null;
      }
    }
  }
}

async function attachCounts(
  model: ModelName,
  rows: Record<string, unknown>[],
  spec: { select?: Record<string, unknown> },
): Promise<void> {
  const selected = spec?.select ?? {};
  await Promise.all(
    rows.map(async (row) => {
      const counts: Record<string, number> = {};
      await Promise.all(
        Object.entries(selected).map(async ([relName, on]) => {
          if (!on) return;
          const rel = RELATIONS[model]?.[relName];
          if (!rel) {
            counts[relName] = 0;
            return;
          }
          const localValue = row[rel.localField];
          counts[relName] =
            localValue === null || localValue === undefined
              ? 0
              : await count(rel.model, { [rel.foreignField]: localValue });
        }),
      );
      row._count = counts;
    }),
  );
}

// ---------------------------------------------------------------------------
// reads
// ---------------------------------------------------------------------------

type ReadArgs = {
  where?: Record<string, unknown>;
  select?: Record<string, unknown>;
  include?: Record<string, unknown>;
  orderBy?: unknown;
  take?: number;
  skip?: number;
};

async function readRows(model: ModelName, args: ReadArgs): Promise<Record<string, unknown>[]> {
  const relations = collectRelations(model, args.select, args.include);

  const wantCols: string[] = args.select
    ? Object.keys(args.select).filter((k) => COLUMNS[model].includes(k))
    : [...COLUMNS[model]];

  const fetchCols = new Set(wantCols);
  for (const [name] of Object.entries(relations)) {
    if (name === "_count") continue;
    const rel = RELATIONS[model]?.[name];
    if (rel) fetchCols.add(rel.localField);
  }

  const params: string[] = [`select=${[...fetchCols].join(",")}`];
  params.push(...buildFilters(model, args.where));
  if (args.orderBy) params.push(`order=${orderParam(args.orderBy)}`);
  if (args.take !== undefined) params.push(`limit=${args.take}`);
  if (args.skip !== undefined) params.push(`offset=${args.skip}`);

  const res = await restCall<Record<string, unknown>[]>(model, { query: params.join("&") });
  let rows = (Array.isArray(res.data) ? res.data : []).map((r) => normalizeRow(model, r));

  if (Object.keys(relations).length > 0) await attachRelations(model, rows, relations);

  if (args.select) rows = rows.map((r) => project(r, args.select!));
  return rows;
}

async function count(model: ModelName, where?: Record<string, unknown>): Promise<number> {
  const params = ["select=id", ...buildFilters(model, where)];
  const res = await restCall<unknown>(model, {
    method: "HEAD",
    query: params.join("&"),
    prefer: "count=exact",
  });
  return parseTotal(res.contentRange);
}

async function groupBy(
  model: ModelName,
  args: { by: string[]; where?: Record<string, unknown>; _count?: { _all?: boolean } },
): Promise<Record<string, unknown>[]> {
  const by = args.by ?? [];
  const baseParams = [`select=${by.join(",")}`, ...buildFilters(model, args.where)];

  // Supabase disables PostgREST aggregate functions, so group by fetching the
  // `by` columns (paginated) and counting in memory.
  const page = 1000;
  const hardCap = 100_000;
  const all: Record<string, unknown>[] = [];
  let offset = 0;
  for (;;) {
    const res = await restCall<Record<string, unknown>[]>(model, {
      query: [...baseParams, `limit=${page}`, `offset=${offset}`].join("&"),
    });
    const rows = Array.isArray(res.data) ? res.data : [];
    all.push(...rows);
    if (rows.length < page || all.length >= hardCap) break;
    offset += page;
  }

  const groups = new Map<string, { key: Record<string, unknown>; count: number }>();
  for (const row of all) {
    const key: Record<string, unknown> = {};
    for (const b of by) key[b] = row[b];
    const k = JSON.stringify(key);
    const g = groups.get(k) ?? { key, count: 0 };
    g.count += 1;
    groups.set(k, g);
  }

  return [...groups.values()].map((g) => ({ ...g.key, _count: { _all: g.count } }));
}

// ---------------------------------------------------------------------------
// writes
// ---------------------------------------------------------------------------

type WriteArgs = {
  where?: Record<string, unknown>;
  data?: Record<string, unknown>;
  select?: Record<string, unknown>;
  include?: Record<string, unknown>;
};

function hasIncrement(data: Record<string, unknown> | undefined): boolean {
  if (!data) return false;
  return Object.values(data).some(
    (v) => v && typeof v === "object" && "increment" in (v as Record<string, unknown>),
  );
}

function prepareRow(
  model: ModelName,
  data: Record<string, unknown> | undefined,
  opts: { create: boolean },
): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined) continue;
    if (value instanceof Date) {
      row[key] = toDbDate(value);
    } else if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      ("increment" in (value as object) || "decrement" in (value as object) || "set" in (value as object))
    ) {
      throw new UnsupportedQueryError(
        `Edge data layer does not support atomic field updates (${model}.${key}).`,
      );
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      throw new UnsupportedQueryError(`Edge data layer does not support nested writes (${model}.${key}).`);
    } else {
      row[key] = value;
    }
  }

  if (opts.create) {
    // Only models whose table actually has an `id` column get a client-generated
    // id. `Setting` (PK: key) and `Counter` (PK: key) do not — adding one makes
    // PostgREST reject the insert with PGRST204.
    if (row.id === undefined && COLUMNS[model].includes("id")) row.id = newId();
    if (HAS_CREATED_AT[model] && row.createdAt === undefined) row.createdAt = toDbDate(new Date());
  }
  if (HAS_UPDATED_AT[model]) row.updatedAt = toDbDate(new Date());
  return row;
}

function finishWrite(
  model: ModelName,
  row: Record<string, unknown>,
  args: WriteArgs,
): Record<string, unknown> {
  void model;
  return args.select ? project(row, args.select) : row;
}

async function create(model: ModelName, args: WriteArgs): Promise<Record<string, unknown>> {
  const row = prepareRow(model, args.data, { create: true });
  const res = await restCall<Record<string, unknown>[]>(model, {
    method: "POST",
    body: [row],
    prefer: "return=representation",
  });
  return finishWrite(model, normalizeRow(model, first(res.data)), args);
}

async function update(model: ModelName, args: WriteArgs): Promise<Record<string, unknown>> {
  const filter = buildFilters(model, args.where).join("&");
  const row = prepareRow(model, args.data, { create: false });
  const res = await restCall<Record<string, unknown>[]>(model, {
    method: "PATCH",
    query: filter,
    body: row,
    prefer: "return=representation",
  });
  return finishWrite(model, normalizeRow(model, first(res.data)), args);
}

async function updateMany(
  model: ModelName,
  args: WriteArgs,
): Promise<{ count: number }> {
  const filter = buildFilters(model, args.where).join("&");
  const row = prepareRow(model, args.data, { create: false });
  const res = await restCall<unknown>(model, {
    method: "PATCH",
    query: filter,
    body: row,
    prefer: "count=exact",
  });
  return { count: parseTotal(res.contentRange) };
}

async function deleteMany(
  model: ModelName,
  args: { where?: Record<string, unknown> },
): Promise<{ count: number }> {
  const filter = buildFilters(model, args.where).join("&");
  const res = await restCall<unknown>(model, {
    method: "DELETE",
    query: filter,
    prefer: "return=representation,count=exact",
  });
  const total = parseTotal(res.contentRange);
  return { count: total || (Array.isArray(res.data) ? res.data.length : 0) };
}

type UpsertArgs = {
  where?: Record<string, unknown>;
  create?: Record<string, unknown>;
  update?: Record<string, unknown>;
  select?: Record<string, unknown>;
  include?: Record<string, unknown>;
};

async function upsert(model: ModelName, args: UpsertArgs): Promise<Record<string, unknown>> {
  const createData = args.create ?? {};
  const updateData = args.update ?? {};

  // Atomic counter increment (the only `increment` in the codebase): PostgREST
  // cannot do `col = col + 1`, so we use a small SQL function instead.
  if (hasIncrement(updateData)) {
    if (model !== "Counter") {
      throw new UnsupportedQueryError(`Edge data layer does not support increment on ${model}.`);
    }
    const key = String((args.where ?? {}).key ?? "");
    const res = await rpcCall<Record<string, unknown>[]>("next_counter", { p_key: key });
    return finishWrite(model, normalizeRow(model, first(res.data)), args);
  }

  const filter = buildFilters(model, args.where).join("&");
  const existing = await restCall<Record<string, unknown>[]>(model, {
    query: `select=*&${filter}&limit=1`,
  });
  if (Array.isArray(existing.data) && existing.data.length > 0) {
    const row = prepareRow(model, updateData, { create: false });
    const res = await restCall<Record<string, unknown>[]>(model, {
      method: "PATCH",
      query: filter,
      body: row,
      prefer: "return=representation",
    });
    return finishWrite(model, normalizeRow(model, first(res.data)), args);
  }

  try {
    const row = prepareRow(model, createData, { create: true });
    const res = await restCall<Record<string, unknown>[]>(model, {
      method: "POST",
      body: [row],
      prefer: "return=representation",
    });
    return finishWrite(model, normalizeRow(model, first(res.data)), args);
  } catch (err) {
    // Lost a race with a concurrent insert: fall back to updating the row.
    if (err instanceof RestError && (err.code === "23505" || err.status === 409)) {
      const row = prepareRow(model, updateData, { create: false });
      const res = await restCall<Record<string, unknown>[]>(model, {
        method: "PATCH",
        query: filter,
        body: row,
        prefer: "return=representation",
      });
      return finishWrite(model, normalizeRow(model, first(res.data)), args);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// delegate + client
// ---------------------------------------------------------------------------

function delegate(model: ModelName) {
  return {
    findUnique: async (args: ReadArgs) => (await readRows(model, args))[0] ?? null,
    findUniqueOrThrow: async (args: ReadArgs) => {
      const row = (await readRows(model, args))[0];
      if (!row) throw new Error(`${model} record not found.`);
      return row;
    },
    findFirst: async (args: ReadArgs = {}) => (await readRows(model, { ...args, take: 1 }))[0] ?? null,
    findMany: (args: ReadArgs = {}) => readRows(model, args),
    create: (args: WriteArgs) => create(model, args),
    update: (args: WriteArgs) => update(model, args),
    updateMany: (args: WriteArgs) => updateMany(model, args),
    upsert: (args: UpsertArgs) => upsert(model, args),
    deleteMany: (args: { where?: Record<string, unknown> }) => deleteMany(model, args),
    count: (args: { where?: Record<string, unknown> } = {}) => count(model, args.where),
    groupBy: (args: { by: string[]; where?: Record<string, unknown>; _count?: { _all?: boolean } }) =>
      groupBy(model, args),
  };
}

/**
 * Build the Prisma-compatible edge client. The returned object is structurally
 * compatible with the parts of the Prisma Client this app uses, and is cast to
 * the real client type in `db.ts`.
 */
export function createEdgeClient() {
  return {
    merchant: delegate("Merchant"),
    apiKey: delegate("ApiKey"),
    payment: delegate("Payment"),
    counter: delegate("Counter"),
    webhookDelivery: delegate("WebhookDelivery"),
    sweepDestination: delegate("SweepDestination"),
    sweep: delegate("Sweep"),
    setting: delegate("Setting"),
    withdrawal: delegate("Withdrawal"),
    refund: delegate("Refund"),
    paymentLink: delegate("PaymentLink"),
    session: delegate("Session"),
    securityEvent: delegate("SecurityEvent"),
    // Not used on the edge (the health probe calls restPing directly), but kept
    // so anything that accidentally reaches for them fails loudly, not silently.
    $queryRaw: () => {
      throw new UnsupportedQueryError("Raw SQL is not available in the edge data layer.");
    },
    $connect: async () => {},
    $disconnect: async () => {},
  };
}
