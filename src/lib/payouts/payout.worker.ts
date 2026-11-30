// PROPOSED — Mass Payouts execution worker (Part 1B). NOT wired.
//
// This is the function a BullMQ `Worker` calls for the `payout.item` queue. The
// queue itself is a port; see docs/architecture/PART1B_MASS_PAYOUTS_AND_WEBHOOKS.md
// for the 20-line BullMQ/Redis adapter.
//
// Safety:
//   * idempotent — a completed item is skipped;
//   * no double-spend — the executor resumes from the persisted txHash/nonce;
//   * retries — transient errors are re-thrown so the queue backs off
//     exponentially; permanent errors mark the item failed.

import { isTransientError, isUncertainError } from "./execution";
import { DEFAULT_SAFETY_MODE, SafetyError, type SafetyMode } from "./types";
import type {
  BatchStatus,
  BatchStore,
  Clock,
  PayoutExecuteRequest,
  PayoutExecutor,
  PayoutItemRecord,
  PayoutJobData,
} from "./types";

export interface PayoutWorkerDeps {
  store: BatchStore;
  executor: PayoutExecutor;
  clock: Clock;
  /**
   * AUDIT FIX (Round 2, F-19): fail safe. Defaults to `strict`, which refuses
   * to execute unless the store provides an atomic `claimItem`. `best_effort`
   * is only for tests of the legacy read-then-write path.
   */
  safety?: SafetyMode;
}

function requestOf(raw: PayoutJobData): PayoutExecuteRequest {
  return {
    batchId: raw.batchId,
    itemId: raw.itemId,
    fundingCurrency: raw.fundingCurrency,
    recipient: raw.recipient,
    amountUsdCents: BigInt(raw.amountUsdCents),
  };
}

async function finalizeIfDone(deps: PayoutWorkerDeps, batchId: string): Promise<void> {
  const batch = await deps.store.get(batchId);
  if (!batch) return;
  // AUDIT FIX (Round 2): `uncertain` items block finalisation on purpose. The
  // batch must not be reported complete/failed while an item may have moved
  // money that nobody has reconciled yet.
  const done = batch.items.every((i) => i.status === "completed" || i.status === "failed");
  if (!done) return;
  const completed = batch.items.filter((i) => i.status === "completed").length;
  const failed = batch.items.length - completed;
  const status: BatchStatus =
    failed === 0 ? "completed" : completed === 0 ? "failed" : "partially_completed";
  await deps.store.updateBatch(batchId, {
    status,
    updatedAt: deps.clock.now().toISOString(),
  });
}

/** Process one recipient. Safe to call twice for the same job. */
export async function processPayoutJob(
  raw: PayoutJobData,
  deps: PayoutWorkerDeps,
): Promise<void> {
  const safety: SafetyMode = deps.safety ?? DEFAULT_SAFETY_MODE;
  if (safety === "strict" && !deps.store.claimItem) {
    // Fail closed BEFORE reading/executing anything: without an atomic claim two
    // workers (or a queue redelivery) can both broadcast the same item.
    throw new SafetyError(["store.claimItem"]);
  }

  const batch = await deps.store.get(raw.batchId);
  if (!batch) throw new Error(`batch ${raw.batchId} not found`);
  const item = batch.items.find((i) => i.id === raw.itemId);
  if (!item) throw new Error(`item ${raw.itemId} not found`);

  // AUDIT FIX (Round 2): a rejected batch can still have orphan jobs if the
  // partial-enqueue compensation could not remove them. Such a job must be a
  // no-op, otherwise money moves for a batch the caller was told failed.
  if (batch.status === "rejected") return;

  if (item.status === "completed") return; // idempotent no-op

  const now = () => deps.clock.now().toISOString();

  // AUDIT FIX (isolated): two workers can receive the same job after a retry
  // or a duplicate enqueue. A read-then-write status update lets both proceed
  // and both broadcast. When the store supports it, claim the item in one
  // atomic compare-and-set; the loser exits without touching money.
  if (deps.store.claimItem) {
    // Only a `queued` item may be claimed. Allowing `processing`/`confirming`
    // here would let a duplicate delivery steal an in-flight job (or re-execute
    // one whose tx is already broadcast) and defeat the compare-and-set.
    const won = await deps.store.claimItem(
      raw.batchId,
      raw.itemId,
      ["queued"],
      "processing",
      { attempts: item.attempts + 1, updatedAt: now() },
    );
    if (!won) return;
  } else {
    await deps.store.updateItem(raw.batchId, raw.itemId, {
      status: "processing",
      attempts: item.attempts + 1,
      updatedAt: now(),
    });
  }
  await deps.store.updateBatch(raw.batchId, { status: "processing", updatedAt: now() });

  let result: Awaited<ReturnType<PayoutExecutor["execute"]>>;
  try {
    result = await deps.executor.execute(requestOf(raw), {
      txHash: item.txHash,
      nonce: item.nonce,
      providerRef: item.providerRef,
    });
  } catch (err) {
    // AUDIT FIX (Round 2, L-5): an unknown outcome is parked, never retried and
    // never called "failed". The persisted provider/tx reference (when known)
    // is kept so reconciliation can look it up without a second send.
    if (isUncertainError(err)) {
      await deps.store.updateItem(raw.batchId, raw.itemId, {
        status: "uncertain",
        error: (err as Error).message,
        providerRef: err.providerRef ?? item.providerRef,
        txHash: err.txHash ?? item.txHash,
        updatedAt: now(),
      });
      // Deliberately do NOT finalize: the batch stays open for reconciliation.
      return;
    }
    if (isTransientError(err)) {
      await deps.store.updateItem(raw.batchId, raw.itemId, {
        status: "queued",
        error: (err as Error).message,
        updatedAt: now(),
      });
      throw err; // the queue retries with exponential backoff
    }
    await deps.store.updateItem(raw.batchId, raw.itemId, {
      status: "failed",
      error: (err as Error).message,
      updatedAt: now(),
    });
    await finalizeIfDone(deps, raw.batchId);
    return;
  }

  await deps.store.updateItem(raw.batchId, raw.itemId, {
    status: result.status === "completed" ? "completed" : "confirming",
    txHash: result.txHash,
    nonce: result.nonce,
    providerRef: result.providerRef,
    error: undefined,
    updatedAt: now(),
  });
  await finalizeIfDone(deps, raw.batchId);
}

/**
 * Confirmation poll — call on a short interval for items in `confirming`. It
 * only observes the persisted tx/provider ref; it never creates a new tx.
 */
export async function confirmPayoutItem(
  raw: PayoutJobData,
  deps: PayoutWorkerDeps,
): Promise<"confirming" | "completed" | "failed" | "skipped"> {
  const batch = await deps.store.get(raw.batchId);
  const item: PayoutItemRecord | undefined = batch?.items.find((i) => i.id === raw.itemId);
  if (!batch || !item) return "skipped";
  if (item.status === "completed") return "completed";
  if (item.status !== "confirming") return "skipped";

  let result: Awaited<ReturnType<PayoutExecutor["execute"]>>;
  try {
    result = await deps.executor.execute(requestOf(raw), {
      txHash: item.txHash,
      nonce: item.nonce,
      providerRef: item.providerRef,
    });
  } catch (err) {
    if (isTransientError(err)) return "confirming";
    await deps.store.updateItem(raw.batchId, raw.itemId, {
      status: "failed",
      error: (err as Error).message,
      updatedAt: deps.clock.now().toISOString(),
    });
    await finalizeIfDone(deps, raw.batchId);
    return "failed";
  }

  if (result.status === "completed") {
    await deps.store.updateItem(raw.batchId, raw.itemId, {
      status: "completed",
      updatedAt: deps.clock.now().toISOString(),
    });
    await finalizeIfDone(deps, raw.batchId);
    return "completed";
  }
  return "confirming";
}