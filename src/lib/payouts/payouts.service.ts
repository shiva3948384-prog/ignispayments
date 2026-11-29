// PROPOSED — Mass Payouts service (Part 1B). NOT wired.
//
// estimate() is pure math (no state). createBatch() enforces the idempotency
// key, checks the settled balance, saves the itemised receipt + item rows, and
// enqueues one job per recipient. getBatch() returns live progress.

import { estimatePayoutBatch, normalizeBatchInput, type PayoutEstimateDeps } from "./fees";
import { ApiError } from "./types";
import type {
  BalanceReader,
  BatchStore,
  Clock,
  IdFactory,
  IdempotencyStore,
  PayoutBatchInput,
  PayoutBatchRecord,
  PayoutEstimate,
  PayoutItemRecord,
  PayoutJobData,
  QueuePort,
} from "./types";

export interface PayoutsServiceDeps {
  estimate: PayoutEstimateDeps;
  store: BatchStore;
  idempotency: IdempotencyStore;
  balance: BalanceReader;
  queue: QueuePort;
  clock: Clock;
  ids: IdFactory;
}

/** Stable, cheap fingerprint of the request body (detects key reuse). */
function hashInput(input: PayoutBatchInput): string {
  const s = JSON.stringify(input);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export class PayoutsService {
  constructor(private readonly deps: PayoutsServiceDeps) {}

  /** POST /v1/payouts/estimate — never mutates state. */
  async estimate(_merchantId: string, raw: unknown): Promise<PayoutEstimate> {
    return estimatePayoutBatch(this.parse(raw), this.deps.estimate);
  }

  /** POST /v1/payouts/batch — idempotent, balance-checked, then enqueued. */
  async createBatch(
    merchantId: string,
    raw: unknown,
    idempotencyKey: string,
  ): Promise<{ batch: PayoutBatchRecord; replayed: boolean }> {
    if (!idempotencyKey || idempotencyKey.length < 8) {
      throw new ApiError(
        400,
        "IDEMPOTENCY_KEY_REQUIRED",
        "Provide a unique Idempotency-Key header (>= 8 characters).",
      );
    }
    const input = this.parse(raw);
    const requestHash = hashInput(input);

    const begin = await this.deps.idempotency.begin(idempotencyKey, merchantId, requestHash);
    if (begin.kind === "replay") {
      const batch = await this.deps.store.get(begin.batchId);
      if (!batch) throw new ApiError(500, "IDEMPOTENCY_STATE_LOST");
      return { batch, replayed: true };
    }
    if (begin.kind === "conflict") {
      throw new ApiError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "This Idempotency-Key was already used with a different payload.",
      );
    }
    if (begin.kind === "in_progress") {
      throw new ApiError(
        409,
        "IDEMPOTENCY_IN_PROGRESS",
        "A batch with this Idempotency-Key is still being created.",
      );
    }

    try {
      const estimate = await estimatePayoutBatch(input, this.deps.estimate);
      if (!estimate.valid) {
        throw new ApiError(422, "INVALID_PAYOUT_BATCH", "One or more recipients are invalid.", {
          errors: estimate.errors,
          warnings: estimate.warnings,
        });
      }

      const available = await this.deps.balance.availableUsdCents(merchantId);
      if (available < estimate.totalRequiredUsdCents) {
        throw new ApiError(
          402,
          "INSUFFICIENT_BALANCE",
          "The settled balance does not cover principal + itemised fees.",
          {
            requiredUsdCents: estimate.totalRequiredUsdCents.toString(),
            availableUsdCents: available.toString(),
          },
        );
      }

      const now = this.deps.clock.now().toISOString();
      const batchId = this.deps.ids.batch();
      const items: PayoutItemRecord[] = input.recipients.map((r, index) => ({
        id: this.deps.ids.item(),
        batchId,
        index,
        address: r.address,
        amount: r.amount,
        currency: r.currency,
        network: r.network,
        amountUsdCents: estimate.recipients[index]?.principalUsdCents ?? 0n,
        status: "queued",
        attempts: 0,
        updatedAt: now,
      }));

      const batch: PayoutBatchRecord = {
        id: batchId,
        merchantId,
        fundingCurrency: input.fundingCurrency,
        idempotencyKey,
        status: "pending",
        recipientCount: input.recipients.length,
        receipt: estimate,
        items,
        createdAt: now,
        updatedAt: now,
      };

      await this.deps.store.create(batch);

      for (const item of items) {
        const data: PayoutJobData = {
          batchId,
          itemId: item.id,
          fundingCurrency: input.fundingCurrency,
          recipient: input.recipients[item.index],
          amountUsdCents: item.amountUsdCents.toString(),
        };
        await this.deps.queue.add("payout.item", data, {
          jobId: `${batchId}:${item.id}`,
          attempts: 5,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        });
      }

      await this.deps.idempotency.complete(idempotencyKey, merchantId, batchId);
      return { batch, replayed: false };
    } catch (err) {
      await this.deps.idempotency.abort(idempotencyKey, merchantId).catch(() => undefined);
      throw err;
    }
  }

  /** GET /v1/payouts/:batch_id — 404 for another merchant's batch. */
  async getBatch(merchantId: string, batchId: string): Promise<PayoutBatchRecord> {
    const batch = await this.deps.store.get(batchId);
    if (!batch || batch.merchantId !== merchantId) {
      throw new ApiError(404, "BATCH_NOT_FOUND");
    }
    return batch;
  }

  private parse(raw: unknown): PayoutBatchInput {
    try {
      return normalizeBatchInput(raw);
    } catch (e) {
      throw new ApiError(400, "INVALID_BODY", (e as Error).message);
    }
  }
}