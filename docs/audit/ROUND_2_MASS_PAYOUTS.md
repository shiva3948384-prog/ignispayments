# Round 2 — Mass Payouts (Fail-Safe, Partial Enqueue, Uncertainty)

Harnesses (offline; `mass-payouts-http` uses a `127.0.0.1` loopback server only):
- `scripts/audit/mass-payouts-http.ts` — **135 passed, 0 failed**
- `scripts/payouts-test.ts` (unit) — **171 passed, 0 failed**

Endpoints covered: `POST /v1/payouts/estimate`, `POST /v1/payouts/batch`,
`GET /v1/payouts/:id`. Plus auth, idempotency, atomic reservation, queue
behaviour, worker races and confirmation.

---

## 1. F-19 — optional atomic ports now fail safe (fixed)

Round 1's `PayoutsService`/`PayoutWorker` ports were **optional**, so a store
that omitted `claimItem`/`reserve` silently degraded to the racy path. Round 2
introduces `SafetyMode = "strict" | "best_effort"` with
`DEFAULT_SAFETY_MODE = "strict"`.

| Case | Asserted |
|---|---|
| Missing `balance.reserveUsdCents` | `SAFETY_DEPENDENCY_UNAVAILABLE` (500); response names the missing port; **no batch persisted** |
| Present reserve, missing `queue.remove` | `SAFETY_DEPENDENCY_UNAVAILABLE`; names `queue.remove` |
| Worker without an atomic `claimItem` | throws `SafetyError`; executor **never called** |
| `safety: "best_effort"` | explicit opt-out still works (for legacy fakes only) |

Missing atomic ports now throw **before any money moves**. `best_effort` is an
explicit, documented, test-only opt-out — not a silent default.

## 2. Recipient limits

| Size | Result |
|---|---|
| 1 / 10 / 50 / 100 / **250** / 500 | `201`; item count == N; **one job per recipient**; flat fee = **13 × N** cents; reservation = **118 × N** cents |
| 501 / 1000 | `422` `TOO_MANY_RECIPIENTS`; **nothing enqueued** |

The flat fee of 13¢/recipient reflects the F-16 fix (₹10 @ ₹80/USD, rounded up).

## 3. Partial enqueue + queue.remove failure

Enqueue fails at item 3 **and** the compensation channel itself is down
(`failAllRemoves`). The caller must learn exactly which jobs may still be live:

```
✓ compensation failure: still 503
✓ compensation failure: error code ENQUEUE_PARTIAL
✓ compensation failure: removed = 0
✓ compensation failure: all 3 live jobs reported (compensationFailures)
✓ compensation failure: orphan jobs still queued
✓ compensation failure: reservation released
✓ compensation failure: batch marked rejected
✓ compensation failure: orphan job did not execute
```

**Fail-safe property:** even if a job cannot be removed from the queue, the batch
is `rejected`, the reservation is released, and the worker treats an orphan job
as a **no-op** (batch rejected → nothing executes). A stuck remove cannot move
money.

## 4. Lost provider response → uncertain (new)

A provider accepts a payout but the reply is lost. Guessing would double-pay;
failing would hide a live order. Round 2 adds a `"uncertain"` `PayoutStatus` and
`PayoutUncertainError` (in `src/lib/payouts/execution.ts`).

```
✓ uncertain: worker does not rethrow (no auto-retry)
✓ uncertain: item parked as uncertain
✓ uncertain: batch not finalised (stays processing)
✓ uncertain: redelivery does not re-execute
✓ uncertain: providerRef preserved for reconciliation
```

The item is **parked**, never retried, and it **blocks batch finalisation**. When
a provider ref is known it is preserved for reconciliation.

## 5. Worker races and confirmation

| Area | Asserted |
|---|---|
| Worker race | executor called **exactly once**; item `confirming`; attempts incremented once; batch `processing`; duplicate after broadcast is a no-op |
| Confirmation | `confirm` returns `completed`; item/batch completed |
| Transient error | re-thrown for the queue; item back to `queued`; **no tx hash persisted**; lost-response double-send risk documented |
| Unsupported routing | `USDT.TRC20` vs `USDT.BEP20` is `CROSS_CHAIN`; unsupported pairs rejected |

## 6. Fee expectations (F-16)

Estimate receipts use the FX-converted ₹10 flat fee. The harness asserts
`flatFeeUsdCents == "13"` per recipient (₹10 @ ₹80/USD) and
`flatFeeInrPaise == 1000n` per recipient, with `principalUsdCents` returned as a
**string** (bigint-safe).

## 7. Live execution remains blocked

The mass-payout code is **proposed/isolated**. `AUTO_PAYOUT_ENABLED=true` in
`wrangler.jsonc` is a live-gate flag. Nothing in this audit enables or reaches a
live payout path.

---

## Result

`mass-payouts-http.ts`: **135/135**. `payouts-test.ts`: **171/171**.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
