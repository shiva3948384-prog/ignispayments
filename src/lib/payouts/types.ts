// =============================================================================
// PROPOSED — Mass Payouts (Part 1B). NOT wired into the live app.
// =============================================================================
//
// Production-quality, dependency-injected code for the Mass Payouts API and its
// execution worker. Nothing imports it into the running app; the queue, Redis,
// signers and broadcasters are all behind ports, so it type-checks and unit-tests
// without BullMQ/Redis installed. See
// docs/architecture/PART1B_MASS_PAYOUTS_AND_WEBHOOKS.md for the BullMQ adapter
// and the go-live gate (XR-12).
//
// Money on this path is always integer USD cents (bigint). A "batch" is funded
// in `fundingCurrency`; a recipient paid in a different currency is a
// cross-chain swap whose swap + liquidity costs are separate, itemised lines.

export type PayoutStatus =
  | "queued"
  | "processing"
  | "confirming"
  | "completed"
  | "failed"
  /**
   * AUDIT FIX (Round 2): the executor could not prove whether a write was
   * accepted (e.g. a provider HTTP response was lost after the request was
   * sent). Money may have moved, so this is NOT a retryable `queued` state and
   * NOT a terminal `failed`. It must be reconciled against the provider/tx
   * before any second attempt; an `uncertain` item blocks batch finalisation.
   */
  | "uncertain";

/**
 * Fail-safe policy for the optional safety ports.
 *
 * - `strict` (DEFAULT): the service/worker refuse to run unless every safety
 *   port (`balance.reserveUsdCents` / `releaseUsdCents`, `queue.remove`,
 *   `store.claimItem`) is present. Missing ports throw BEFORE any money moves.
 * - `best_effort`: legacy behaviour; absent ports fall back to the racy
 *   read-then-write path. ONLY for isolated tests of that fallback.
 */
export type SafetyMode = "strict" | "best_effort";

export const DEFAULT_SAFETY_MODE: SafetyMode = "strict";

/** Thrown when a required safety dependency is missing in `strict` mode. */
export class SafetyError extends Error {
  constructor(public readonly missing: string[]) {
    super(`SAFETY_DEPENDENCY_UNAVAILABLE: ${missing.join(", ")}`);
    this.name = "SafetyError";
  }
}

export type BatchStatus =
  | "pending"
  | "processing"
  | "completed"
  | "partially_completed"
  | "failed"
  | "rejected";

export interface PayoutRecipientInput {
  /** Destination on-chain address. */
  address: string;
  /** Decimal string in `currency`, e.g. "12.5". */
  amount: string;
  /** Canonical currency id, e.g. "USDT.BEP20", "BTC", "SOL". */
  currency: string;
  /** Network code, e.g. "BEP20", "TRC20", "SOL". */
  network: string;
}

export interface PayoutBatchInput {
  /** What the merchant funds the batch with, e.g. "USDT.BEP20". */
  fundingCurrency: string;
  recipients: PayoutRecipientInput[];
}

export interface PayoutEstimateRecipient {
  index: number;
  address: string;
  amount: string;
  currency: string;
  network: string;
  route: "DIRECT" | "CROSS_CHAIN";
  targetAmount?: string;
  principalUsdCents: bigint;
  networkGasUsdCents: bigint;
  swapPartnerFeeUsdCents: bigint;
  liquidityUsdCents: bigint;
  /** What this recipient costs the merchant: principal + its fees. */
  totalDebitUsdCents: bigint;
  error?: string;
}

export type PayoutFeeCode =
  | "PAYOUT_PRINCIPAL"
  | "PAYOUT_FLAT"
  | "NETWORK_GAS"
  | "SWAP_PARTNER"
  | "THIRD_PARTY_LIQUIDITY";

export interface PayoutFeeLine {
  code: PayoutFeeCode;
  label: string;
  amountUsdCents: bigint;
}

export interface PayoutEstimate {
  version: "1.0";
  valid: boolean;
  errors: string[];
  warnings: string[];
  fundingCurrency: string;
  recipientCount: number;
  principalUsdCents: bigint;
  /** Flat fee in INR paise: ₹10 × recipients (the invariant). */
  flatFeeInrPaise: bigint;
  /** Quote-time FX (micro-INR per USD) used to convert the flat fee. */
  fxMicro: bigint;
  flatFeeUsdCents: bigint;
  networkGasUsdCents: bigint;
  swapPartnerFeeUsdCents: bigint;
  liquidityUsdCents: bigint;
  /** Exact total the merchant must hold: principal + every fee. */
  totalRequiredUsdCents: bigint;
  recipients: PayoutEstimateRecipient[];
  lineItems: PayoutFeeLine[];
  quoteExpiresAt: string;
}

export interface PayoutItemRecord {
  id: string;
  batchId: string;
  index: number;
  address: string;
  amount: string;
  currency: string;
  network: string;
  amountUsdCents: bigint;
  status: PayoutStatus;
  txHash?: string;
  nonce?: string;
  providerRef?: string;
  error?: string;
  attempts: number;
  updatedAt: string;
}

export interface PayoutBatchRecord {
  id: string;
  merchantId: string;
  fundingCurrency: string;
  idempotencyKey: string;
  status: BatchStatus;
  recipientCount: number;
  /** The itemised receipt saved at creation (reproducible). */
  receipt: PayoutEstimate;
  items: PayoutItemRecord[];
  createdAt: string;
  updatedAt: string;
}

/* ================================= ports ================================= */

export interface BatchStore {
  create(batch: PayoutBatchRecord): Promise<void>;
  get(batchId: string): Promise<PayoutBatchRecord | null>;
  updateItem(batchId: string, itemId: string, patch: Partial<PayoutItemRecord>): Promise<void>;
  updateBatch(batchId: string, patch: Partial<PayoutBatchRecord>): Promise<void>;
  /**
   * OPTIONAL atomic compare-and-set for an item status. Implementations backed
   * by a database must do this in one conditional UPDATE
   * (`UPDATE ... WHERE status IN (...)`) so two workers can never both claim the
   * same item. Returns true only for the caller that won the race.
   *
   * The worker falls back to the non-atomic read/update when this is absent, so
   * existing in-memory fakes keep working; production integration MUST provide
   * it (see docs/audit/MASS_PAYOUTS_API_AUDIT.md).
   */
  claimItem?(
    batchId: string,
    itemId: string,
    from: PayoutStatus[],
    to: PayoutStatus,
    patch?: Partial<PayoutItemRecord>,
  ): Promise<boolean>;
}

export interface IdempotencyStore {
  begin(
    key: string,
    merchantId: string,
    requestHash: string,
  ): Promise<
    | { kind: "new" }
    | { kind: "replay"; batchId: string }
    | { kind: "conflict" }
    | { kind: "in_progress" }
  >;
  complete(key: string, merchantId: string, batchId: string): Promise<void>;
  abort(key: string, merchantId: string): Promise<void>;
}

export interface BalanceReader {
  /** Settled, spendable balance in USD cents. */
  availableUsdCents(merchantId: string): Promise<bigint>;
  /**
   * OPTIONAL atomic debit reservation. Implementations must do a single
   * conditional update (e.g. `UPDATE ... SET reserved = reserved + $2 WHERE
   * available - reserved >= $2`) so concurrent batch creates cannot both pass
   * the balance check. Returns the post-reservation spendable balance.
   *
   * The service falls back to a read-only check when this is absent (isolated
   * fakes/tests); production integration MUST provide it.
   */
  reserveUsdCents?(
    merchantId: string,
    amountUsdCents: bigint,
    reference: string,
  ): Promise<{ ok: boolean; availableUsdCents: bigint }>;
  /** OPTIONAL release of a reservation that was not converted into a batch. */
  releaseUsdCents?(
    merchantId: string,
    amountUsdCents: bigint,
    reference: string,
  ): Promise<void>;
}

export interface QueuePort {
  add(
    name: string,
    data: unknown,
    opts?: {
      jobId?: string;
      attempts?: number;
      backoff?: { type: "exponential"; delay: number };
      removeOnComplete?: number | boolean;
      removeOnFail?: number | boolean;
    },
  ): Promise<void>;
  /** OPTIONAL compensation for a partial enqueue (BullMQ `Job.remove()`). */
  remove?(name: string, jobId: string): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface IdFactory {
  batch(): string;
  item(): string;
}

/* ================================ errors ================================= */

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
    public readonly details?: unknown,
  ) {
    super(message ?? code);
    this.name = "ApiError";
  }
}

/* =============================== execution =============================== */

export interface PayoutExecuteRequest {
  batchId: string;
  itemId: string;
  fundingCurrency: string;
  recipient: PayoutRecipientInput;
  amountUsdCents: bigint;
}

export interface PayoutExecutionResult {
  /** "confirming" once a tx/provider ref exists; "completed" if already final. */
  status: "confirming" | "completed";
  txHash?: string;
  nonce?: string;
  providerRef?: string;
}

export interface PayoutExecutor {
  /**
   * `existing` is the persisted state of the item, so a retry never creates a
   * second transaction: if a txHash/nonce is already recorded, the executor
   * checks its status instead of signing again.
   */
  execute(
    req: PayoutExecuteRequest,
    existing?: { txHash?: string; nonce?: string; providerRef?: string },
  ): Promise<PayoutExecutionResult>;
}

export interface PayoutJobData {
  batchId: string;
  itemId: string;
  fundingCurrency: string;
  recipient: PayoutRecipientInput;
  /** bigint as a string across the queue boundary. */
  amountUsdCents: string;
}