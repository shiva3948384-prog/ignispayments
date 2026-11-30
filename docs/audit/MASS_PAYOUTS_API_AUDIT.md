# Mass Payouts API Audit

Scope: the **proposed** Mass Payouts API (Part 1B). It is **not wired** into the running app; nothing imports these modules into a Next.js route. It is type-checked and tested against in-memory ports and loopback HTTP only.

Files:
- `src/lib/payouts/payouts.controller.ts` — framework-agnostic `Request → Response` handlers.
- `src/lib/payouts/payouts.service.ts` — idempotency, estimate, balance reservation, batch creation, enqueue.
- `src/lib/payouts/payout.worker.ts` — item execution + confirmation.
- `src/lib/payouts/fees.ts` — estimate math.
- `src/lib/payouts/types.ts` — ports (store, queue, balance, idempotency, executor, clock, ids).
- `src/lib/payouts/execution.ts`, `nonce-manager.ts` — EVM/Tron/ChangeNOW executors (injected).

---

## 1. Endpoints

| Method | Path | Handler | Success | Notes |
|---|---|---|---|---|
| `POST` | `/v1/payouts/estimate` | `controller.estimate` | `200` | Pure quote; never moves money |
| `POST` | `/v1/payouts/batch` | `controller.createBatch` | `201` (new) / `200` (replay) | **Requires `Idempotency-Key`** (≥ 8 chars) |
| `GET` | `/v1/payouts/:batch_id` | `controller.getBatch` | `200` | Merchant-scoped; other merchants get `404` |

Error envelope: `{ error: CODE, message, details? }`. BigInt is serialised as a **string** (`jsonSafe`, `controller.ts:25-29`), never a JSON number.

### Error codes

| Code | Status | When |
|---|---|---|
| `UNAUTHORIZED` | 401 | No/invalid API key |
| `INVALID_JSON` | 400 | Body is not JSON |
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | Missing/short key |
| `IDEMPOTENCY_CONFLICT` | 409 | Same key, **different** body (SHA-256 mismatch) |
| `IDEMPOTENCY_IN_PROGRESS` | 409 | Same key, still being created |
| `IDEMPOTENCY_STATE_LOST` | 500 | Replay but batch row missing |
| `INVALID_PAYOUT_BATCH` | 422 | Estimate invalid (bad recipient, network mismatch, gas/swap failure) |
| `INSUFFICIENT_BALANCE` | 402 | Reservation fails |
| `ENQUEUE_PARTIAL` | 503 | Queue rejected an item; compensated |
| `BATCH_NOT_FOUND` | 404 | Unknown batch, or another merchant's batch |

## 2. Idempotency

- Key is `(merchantId, Idempotency-Key)` — cross-merchant keys never collide.
- `requestHash = SHA-256(canonical JSON of the normalised input)` (`hashInput`), so a **different** body with the same key is a `409`, and a **same** body is a `200` replay that **enqueues nothing**.
- The original 32-bit FNV-1a hash was replaced because a collision would silently replay the **wrong** batch (F-11).

## 3. Balance safety

- The service uses `reserveUsdCents(merchantId, total, reference)` when the port provides it (production must), falling back to a read-only check for fakes.
- On **any** later failure the reservation is **released** (`releaseUsdCents`) in the `catch` (`service.ts:~215`).
- Concurrent creates for different keys with only one batch's balance: exactly **one `201`, one `402`**, one batch persisted.

## 4. Partial enqueue

If the queue rejects item N mid-batch:
1. every already-enqueued job is removed (`queue.remove`),
2. the batch is marked `rejected`,
3. the balance reservation is released,
4. the caller gets `503 ENQUEUE_PARTIAL`.

Result: no half-live batch, no stranded reservation.

## 5. Recipient limits

- `MAX_PAYOUT_RECIPIENTS = 500` (`fees.ts:22`).
- `0` recipients → `NO_RECIPIENTS`; `> 500` → `TOO_MANY_RECIPIENTS`.
- Exactly **500 is allowed**; 501/1000 rejected. Sizes **1/10/50/100/500** are accepted (see `MASS_PAYOUTS_TEST_REPORT.md`).

## 6. Symbol ≠ network

- A recipient is `(currency, network, address)`.
- The estimate cannot decide DIRECT vs CROSS_CHAIN from the symbol alone. It calls `canonicalAsset(currency, network)` when injected, and `validateRecipient(r)` to reject `NETWORK_MISMATCH` / `ADDRESS_INVALID` / `UNSUPPORTED_ROUTE`.
- `USDT.TRC20` vs `USDT.BEP20` is **CROSS_CHAIN**, proven over HTTP.

## 7. Worker execution and confirmation

- Worker claims an item **only** from `["queued"]` via `claimItem` (atomic CAS). A duplicate delivery that finds `processing`/`confirming` exits with no side effect.
- The executor receives `existing { txHash, nonce, providerRef }`, so a retry **checks** an existing tx instead of signing again (`types.ts:252-262`).
- `confirmPayoutItem` advances `confirming → completed/failed` by polling; transient errors leave it `confirming`; a reverted tx is permanent.
- Status races: `queued → processing → confirming → completed|failed`; batch finalises to `completed` / `partially_completed` / `failed`.

## 8. Known limitations (must be closed in the production adapter)

| ID | Limitation | Required in production |
|---|---|---|
| L-1 | The in-memory store's `claimItem` is atomic because there is no `await`; a real DB **must** do `UPDATE ... WHERE status IN ('queued')`. | Conditional UPDATE returning rowcount |
| L-2 | `reserveUsdCents` / `releaseUsdCents` are **optional**; without them the service falls back to a check that can race. | Mandatory atomic reserve/release |
| L-3 | The batch is persisted **before** enqueue (`store.create` then `queue.add`). A worker could start before the batch row is visible to it in a multi-process store. | Persist → enqueue in a transaction/outbox, or have the worker re-read the batch |
| L-4 | `queue.remove` is optional; without it partial-enqueue compensation cannot remove already-added jobs. | BullMQ `Job.remove()` wired |
| L-5 | Provider **lost-response** (e.g. ChangeNOW accepted a payout but the HTTP reply was lost) is not automatically reconciled. | Provider status polling keyed by `providerRef` before any retry |
| L-6 | No **dead-letter** / operator alert on permanently failed batches. | Alerting + DLQ |
| L-7 | The proposed Prisma models (`PayoutBatch`, `PayoutItem`) are **not applied** to the live DB. | Additive migration + review |
| L-8 | Flat fee is a hardcoded 12¢ while policy is ₹10 (F-16). | Single FX-converted source of truth |

## 9. Verdict

Under offline testing the proposed API is **correct and concurrency-safe** for the hazards it models (idempotency conflict/replay/in-progress, atomic reservation, partial enqueue, claim-first execution). It is **not** a production system until L-1…L-8 are implemented in a real store/queue and independently reviewed (XR-12). **Not wired, not migrated, not deployed.**

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**