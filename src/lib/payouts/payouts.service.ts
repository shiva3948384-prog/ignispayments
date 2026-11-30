// PROPOSED — Mass Payouts service (Part 1B). NOT wired.
//
// estimate() is pure math (no state). createBatch() enforces the idempotency
// key, checks the settled balance, saves the itemised receipt + item rows, and
// enqueues one job per recipient. getBatch() returns live progress.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { estimatePayoutBatch, normalizeBatchInput, type PayoutEstimateDeps } from "./fees";
import { ApiError, DEFAULT_SAFETY_MODE, SafetyError, type SafetyMode } from "./types";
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
  /**
   * AUDIT FIX (Round 2, F-19): fail safe. Defaults to `strict`, which refuses
   * to create a batch unless the atomic balance reservation and queue
   * compensation ports exist. `best_effort` is only for tests that exercise the
   * legacy racy path.
   */
  safety?: SafetyMode;
}

/**
 * Fingerprint of the request body (detects Idempotency-Key reuse).
 *
 * AUDIT FIX (isolated): this used to be a 32-bit FNV-1a hash. A 32-bit space is
 * small enough that two *different* payer batches can collide (birthday bound
 * ~77k keys at 50%), and a collision would silently replay the first batch
 * instead of reporting an idempotency conflict. SHA-256 makes a collision
 * computationally infeasible and is deterministic across Workers/Node.
 */
export function hashInput(input: PayoutBatchInput): string {
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(input))));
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

    // AUDIT FIX (Round 2, F-19): fail closed. If a production configuration
    // forgets an atomic safety port, refuse to create the batch at all instead
    // of silently degrading to a racy read-then-write path. This runs BEFORE the
    // idempotency key is opened, so a rejection leaves no half-state behind.
    const safety: SafetyMode = this.deps.safety ?? DEFAULT_SAFETY_MODE;
    if (safety === "strict") {
      const missing: string[] = [];
      if (!this.deps.balance.reserveUsdCents) missing.push("balance.reserveUsdCents");
      if (!this.deps.balance.releaseUsdCents) missing.push("balance.releaseUsdCents");
      if (!this.deps.queue.remove) missing.push("queue.remove");
      if (missing.length > 0) {
        throw new ApiError(
          500,
          "SAFETY_DEPENDENCY_UNAVAILABLE",
          "Refusing to create a payout batch without the required atomic safety ports.",
          { missing, safety },
        );
      }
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

    const now = this.deps.clock.now().toISOString();
    const batchId = this.deps.ids.batch();
    let reserved = false;
    let reservedAmount = 0n;

    try {
      const estimate = await estimatePayoutBatch(input, this.deps.estimate);
      if (!estimate.valid) {
        throw new ApiError(422, "INVALID_PAYOUT_BATCH", "One or more recipients are invalid.", {
          errors: estimate.errors,
          warnings: estimate.warnings,
        });
      }

      // AUDIT FIX (isolated): the old code read `availableUsdCents` and then
      // wrote the batch. Two concurrent requests could both pass the check and
      // over-commit the merchant. In `strict` safety the reservation port is
      // mandatory (checked above); the read-only fallback only exists for
      // `best_effort` tests.
      if (this.deps.balance.reserveUsdCents) {
        const r = await this.deps.balance.reserveUsdCents(
          merchantId,
          estimate.totalRequiredUsdCents,
          `${merchantId}:${idempotencyKey}`,
        );
        if (!r.ok) {
          throw new ApiError(
            402,
            "INSUFFICIENT_BALANCE",
            "The settled balance does not cover principal + itemised fees.",
            {
              requiredUsdCents: estimate.totalRequiredUsdCents.toString(),
              availableUsdCents: r.availableUsdCents.toString(),
            },
          );
        }
        reserved = true;
        reservedAmount = estimate.totalRequiredUsdCents;
      } else {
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
      }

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

      // Partial-enqueue safety: if the queue rejects item N, compensate the
      // items already enqueued instead of leaving a half-live batch behind.
      const enqueuedIds: string[] = [];
      try {
        for (const item of items) {
          const jobId = `${batchId}:${item.id}`;
          const data: PayoutJobData = {
            batchId,
            itemId: item.id,
            fundingCurrency: input.fundingCurrency,
            recipient: input.recipients[item.index],
            amountUsdCents: item.amountUsdCents.toString(),
          };
          await this.deps.queue.add("payout.item", data, {
            jobId,
            attempts: 5,
            backoff: { type: "exponential", delay: 2000 },
            removeOnComplete: 1000,
            removeOnFail: 5000,
          });
          enqueuedIds.push(jobId);
        }
      } catch (err) {
        // AUDIT FIX (Round 2): compensation itself can fail. We must not assume
        // a removal that threw actually happened: collect the outcomes so the
        // response names the jobs that may still be live for an operator to
        // reconcile. The batch is still marked `rejected` and the reservation
        // is still released, but the caller sees the compensation gap.
        const removeFailures: string[] = [];
        let removed = 0;
        if (this.deps.queue.remove) {
          const outcomes = await Promise.allSettled(
            enqueuedIds.map((jobId) => this.deps.queue.remove!("payout.item", jobId)),
          );
          outcomes.forEach((o, i) => {
            if (o.status === "fulfilled") removed++;
            else removeFailures.push(enqueuedIds[i]);
          });
        } else {
          // best_effort: no compensation port at all.
          removeFailures.push(...enqueuedIds);
        }
        await this.deps.store
          .updateBatch(batchId, { status: "rejected", updatedAt: now })
          .catch(() => undefined);
        throw new ApiError(
          503,
          "ENQUEUE_PARTIAL",
          removeFailures.length > 0
            ? "The batch could not be fully queued and some jobs could not be removed; reconcile the listed jobs before retrying."
            : "The batch could not be fully queued; nothing will be paid.",
          {
            batchId,
            enqueued: enqueuedIds.length,
            removed,
            total: items.length,
            compensationFailures: removeFailures,
            cause: (err as Error).message,
          },
        );
      }

      await this.deps.idempotency.complete(idempotencyKey, merchantId, batchId);
      reserved = false; // the reservation is now owned by the live batch
      return { batch, replayed: false };
    } catch (err) {
      if (reserved && this.deps.balance.releaseUsdCents) {
        await this.deps.balance
          .releaseUsdCents(merchantId, reservedAmount, `${merchantId}:${idempotencyKey}`)
          .catch(() => undefined);
      }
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