// PROPOSED — payout execution adapters (Part 1B). NOT wired.
//
// Three routes, one interface:
//   * DirectEvmExecutor   — EVM token/native transfer, nonce-managed, idempotent.
//   * TronExecutor        — TRC-20 (USDT) transfer with energy/bandwidth estimate.
//   * CrossCurrencyExecutor — ChangeNOW Payout API for a recipient paid in a
//                             different currency than the batch was funded in.
//
// Idempotency / no double-spend: an executor is given the item's persisted
// `txHash`/`nonce`/`providerRef`. If any exists, it only *checks status*; it
// never signs a second transaction. A retry is therefore safe.

import { parseUnits } from "../units";
import type { EvmNonceManager } from "./nonce-manager";
import type {
  PayoutExecuteRequest,
  PayoutExecutionResult,
  PayoutExecutor,
} from "./types";

/* ================================ errors ================================= */

export class PermanentPayoutError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "PermanentPayoutError";
  }
}

export class TransientPayoutError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "TransientPayoutError";
  }
}

/**
 * The write reached the provider/chain but the outcome could not be observed
 * (e.g. the HTTP response was lost after the request was accepted, or a tx was
 * broadcast but the node dropped the connection before returning the hash).
 *
 * AUDIT FIX (Round 2): this is deliberately NOT a `TransientPayoutError`,
 * because re-running it could double-send. The worker parks the item as
 * `uncertain` so it must be reconciled against the provider/tx before anything
 * else happens. `providerRef` is carried when the caller managed to learn one.
 */
export class PayoutUncertainError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly providerRef?: string,
    public readonly txHash?: string,
  ) {
    super(message ?? code);
    this.name = "PayoutUncertainError";
  }
}

const TRANSIENT_HINTS: RegExp[] = [
  /timeout/i,
  /timed out/i,
  /ETIMEDOUT/,
  /ECONNRESET/,
  /ECONNREFUSED/,
  /socket hang up/i,
  /rate.?limit/i,
  /\b429\b/,
  /\b50[234]\b/,
  /nonce too low/i,
  /replacement transaction underpriced/i,
  /temporar/i,
  /try again/i,
  /service unavailable/i,
];

/** True when a retry may succeed without double-spending. */
export function isTransientError(err: unknown): boolean {
  if (err instanceof PayoutUncertainError) return false;
  if (err instanceof TransientPayoutError) return true;
  if (err instanceof PermanentPayoutError) return false;
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return TRANSIENT_HINTS.some((re) => re.test(msg));
}

/** True when the outcome is unknown and must be reconciled, never retried. */
export function isUncertainError(err: unknown): err is PayoutUncertainError {
  return err instanceof PayoutUncertainError;
}

/* ================================= EVM =================================== */

export interface EvmTransferPlan {
  to: string;
  value: bigint;
  data?: string;
}

export interface EvmChainOps {
  chainFor(currency: string): string;
  decimals(currency: string): number;
  /** Hot-wallet address that signs payouts. */
  fromAddress(): Promise<string>;
  planTransfer(args: {
    chain: string;
    from: string;
    currency: string;
    to: string;
    amount: bigint;
  }): Promise<EvmTransferPlan>;
  sign(args: {
    chain: string;
    plan: EvmTransferPlan;
    nonce: bigint;
    from: string;
  }): Promise<{ raw: string; hash: string }>;
  broadcast(chain: string, raw: string): Promise<string>;
  receiptStatus(chain: string, txHash: string): Promise<"pending" | "success" | "failed">;
}

export class DirectEvmExecutor implements PayoutExecutor {
  constructor(
    private readonly deps: {
      ops: EvmChainOps;
      nonceManager: EvmNonceManager;
    },
  ) {}

  async execute(
    req: PayoutExecuteRequest,
    existing?: { txHash?: string; nonce?: string },
  ): Promise<PayoutExecutionResult> {
    const chain = this.deps.ops.chainFor(req.recipient.currency);

    // Retry path: never re-sign; only observe the existing transaction.
    if (existing?.txHash) {
      const st = await this.deps.ops.receiptStatus(chain, existing.txHash);
      if (st === "success") {
        return { status: "completed", txHash: existing.txHash, nonce: existing.nonce };
      }
      if (st === "failed") throw new PermanentPayoutError("TX_REVERTED", "Transaction reverted.");
      return { status: "confirming", txHash: existing.txHash, nonce: existing.nonce };
    }

    const from = await this.deps.ops.fromAddress();
    const amount = parseUnits(
      req.recipient.amount,
      this.deps.ops.decimals(req.recipient.currency),
    );

    let nonce: bigint | undefined;
    let broadcastAttempted = false;
    try {
      nonce = (await this.deps.nonceManager.acquire(chain, from, 1))[0];
      const plan = await this.deps.ops.planTransfer({
        chain,
        from,
        currency: req.recipient.currency,
        to: req.recipient.address,
        amount,
      });
      const signed = await this.deps.ops.sign({ chain, plan, nonce, from });
      broadcastAttempted = true;
      const hash = await this.deps.ops.broadcast(chain, signed.raw);
      return { status: "confirming", txHash: hash, nonce: nonce.toString() };
    } catch (err) {
      // Before broadcast the nonce is definitely unused -> release it (no gap).
      // After a broadcast attempt the outcome is unknown -> keep it (a retry
      // must not create a second tx with a different nonce).
      if (nonce !== undefined && !broadcastAttempted) {
        await this.deps.nonceManager.release(chain, from, nonce).catch(() => undefined);
      }
      throw err;
    }
  }
}

/* ================================= Tron ================================== */

export interface TronResources {
  energy: bigint;
  bandwidth: bigint;
  trxSun: bigint;
}

export interface TronClient {
  accountResources(address: string): Promise<TronResources>;
  estimateTrc20Energy(args: {
    from: string;
    to: string;
    contract: string;
    amount: bigint;
  }): Promise<{ energy: bigint; bandwidth: bigint }>;
  energyPriceSun(): Promise<bigint>;
  bandwidthPriceSun(): Promise<bigint>;
  trxPriceUsdCents(): Promise<bigint>;
  planTrc20Transfer(args: {
    from: string;
    to: string;
    contract: string;
    amount: bigint;
  }): Promise<{ raw: string; txHash: string }>;
  broadcast(raw: string): Promise<string>;
  receiptStatus(txHash: string): Promise<"pending" | "success" | "failed">;
}

/**
 * Exact-ish TRC-20 fee in USD cents: only the energy/bandwidth the account does
 * not already hold is burned, at the live sun price, converted via TRX price.
 * Rounds up (conservative).
 */
export async function estimateTronFeeUsdCents(args: {
  client: TronClient;
  from: string;
  to: string;
  contract: string;
  amount: bigint;
}): Promise<bigint> {
  const [res, need, energyPrice, bandwidthPrice, trxCents] = await Promise.all([
    args.client.accountResources(args.from),
    args.client.estimateTrc20Energy({
      from: args.from,
      to: args.to,
      contract: args.contract,
      amount: args.amount,
    }),
    args.client.energyPriceSun(),
    args.client.bandwidthPriceSun(),
    args.client.trxPriceUsdCents(),
  ]);

  const energyShort = need.energy > res.energy ? need.energy - res.energy : 0n;
  const bandwidthShort = need.bandwidth > res.bandwidth ? need.bandwidth - res.bandwidth : 0n;
  const sunCost = energyShort * energyPrice + bandwidthShort * bandwidthPrice;
  if (sunCost <= 0n || trxCents <= 0n) return 0n;

  // 1 TRX = 1_000_000 sun.
  return (sunCost * trxCents + 999_999n) / 1_000_000n;
}

export interface TronChainOps {
  contractFor(currency: string): string;
  decimals(currency: string): number;
  fromAddress(): Promise<string>;
  client: TronClient;
}

export class TronExecutor implements PayoutExecutor {
  constructor(private readonly deps: TronChainOps) {}

  async execute(
    req: PayoutExecuteRequest,
    existing?: { txHash?: string },
  ): Promise<PayoutExecutionResult> {
    const client = this.deps.client;

    if (existing?.txHash) {
      const st = await client.receiptStatus(existing.txHash);
      if (st === "success") return { status: "completed", txHash: existing.txHash };
      if (st === "failed") throw new PermanentPayoutError("TX_REVERTED", "TRC-20 tx reverted.");
      return { status: "confirming", txHash: existing.txHash };
    }

    const from = await this.deps.fromAddress();
    const contract = this.deps.contractFor(req.recipient.currency);
    const amount = parseUnits(
      req.recipient.amount,
      this.deps.decimals(req.recipient.currency),
    );
    const plan = await client.planTrc20Transfer({
      from,
      to: req.recipient.address,
      contract,
      amount,
    });
    const hash = await client.broadcast(plan.raw);
    return { status: "confirming", txHash: hash };
  }
}

/* ============================ cross-currency ============================ */

export interface ChangeNowPayoutClient {
  createPayout(args: {
    fromCurrency: string;
    toCurrency: string;
    toAddress: string;
    amount: string;
  }): Promise<{
    id: string;
    status: "pending" | "processing" | "completed" | "failed";
    txHash?: string;
    refundAddress?: string;
  }>;
  getStatus(id: string): Promise<{
    status: "pending" | "processing" | "completed" | "failed";
    txHash?: string;
  }>;
}

export class CrossCurrencyExecutor implements PayoutExecutor {
  constructor(private readonly deps: { client: ChangeNowPayoutClient }) {}

  async execute(
    req: PayoutExecuteRequest,
    existing?: { providerRef?: string },
  ): Promise<PayoutExecutionResult> {
    const client = this.deps.client;

    if (existing?.providerRef) {
      const st = await client.getStatus(existing.providerRef);
      if (st.status === "completed") {
        return { status: "completed", providerRef: existing.providerRef, txHash: st.txHash };
      }
      if (st.status === "failed") {
        throw new PermanentPayoutError("PROVIDER_FAILED", "Cross-chain payout failed.");
      }
      return { status: "confirming", providerRef: existing.providerRef, txHash: st.txHash };
    }

    const res = await client.createPayout({
      fromCurrency: req.fundingCurrency,
      toCurrency: req.recipient.currency,
      toAddress: req.recipient.address,
      amount: req.recipient.amount,
    });
    if (res.status === "failed") {
      throw new PermanentPayoutError("PROVIDER_FAILED", "Cross-chain payout was rejected.");
    }
    if (res.status === "completed") {
      return { status: "completed", providerRef: res.id, txHash: res.txHash };
    }
    return { status: "confirming", providerRef: res.id, txHash: res.txHash };
  }
}

/* ================================ router ================================= */

export class PayoutExecutorRouter implements PayoutExecutor {
  constructor(
    private readonly deps: {
      isTron(currency: string, network: string): boolean;
      evm: PayoutExecutor;
      tron: PayoutExecutor;
      cross: PayoutExecutor;
    },
  ) {}

  execute(
    req: PayoutExecuteRequest,
    existing?: { txHash?: string; nonce?: string; providerRef?: string },
  ): Promise<PayoutExecutionResult> {
    if (req.recipient.currency !== req.fundingCurrency) {
      return this.deps.cross.execute(req, existing);
    }
    if (this.deps.isTron(req.recipient.currency, req.recipient.network)) {
      return this.deps.tron.execute(req, existing);
    }
    return this.deps.evm.execute(req, existing);
  }
}