# Part 1B — Mass Payouts API & Signed Webhooks (proposed)

> **Status: PROPOSED / NOT WIRED.** Everything here is an isolated design
> artifact: nothing is imported by the running app, no migration is applied, no
> queue/Redis/partner keys exist, and no funds can move. Activation is a
> financial-infrastructure change and stays **BLOCKED until independent review
> (XR-12)** signs it off. See §9.

This document specifies the **Mass Payouts API** and the **HMAC-SHA512 webhook
engine** that sit on top of the Part 1 transparency model
(`docs/architecture/PART1_TRANSPARENT_PAYMENTS.md`). The single non-negotiable
rule carries over: **"Actual No Hidden Charges"** — every cost is an explicit
line item, and nothing is ever folded into an FX spread.

---

## 1. What a "batch" is

A merchant funds a batch in one currency (`fundingCurrency`, e.g.
`USDT.BEP20`) and lists up to **500 recipients**, each with an address, an
amount, a `currency` and a `network`.

A recipient whose `currency`/`network` differs from the funding currency is a
**cross-chain leg** (USDT-BEP20 → BTC, or even USDT-BEP20 → USDT-TRC20, which is
a different network and therefore a real bridge). Cross-chain legs are routed
through ChangeNOW's Payout API; their swap-partner fee and third-party liquidity
are **separate, itemised lines**.

---

## 2. Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/payouts/estimate` | 100% itemised quote **before** any money moves. Pure math, no state. |
| `POST` | `/v1/payouts/batch` | Idempotency-checked, balance-checked, receipt saved, jobs enqueued. |
| `GET` | `/v1/payouts/:batch_id` | Live batch progress + per-recipient tx hash & status. |

Implemented in [`payouts.controller.ts`](../../src/lib/payouts/payouts.controller.ts)
(Web `Request`/`Response`, so it plugs into a Next route handler, a Worker or a
small Node server) and [`payouts.service.ts`](../../src/lib/payouts/payouts.service.ts).
Authentication is injected so the module never duplicates the existing API-key
middleware.

### 2.1 `POST /v1/payouts/estimate`

Request:

```json
{
  "fundingCurrency": "USDT.BEP20",
  "recipients": [
    { "address": "0xA…", "amount": "10.5", "currency": "USDT.BEP20", "network": "BEP20" },
    { "address": "bc1…", "amount": "0.001", "currency": "BTC",        "network": "BTC"   }
  ]
}
```

Response (abridged) — exactly what will be debited, nothing hidden:

```
recipientCount            2
principalUsdCents         7475     // the money the recipients actually get
flatFeeUsdCents           24       // ₹10 / $0.12 per recipient
networkGasUsdCents        …        // live gas estimate, per route
swapPartnerFeeUsdCents    …        // 0.30% × principal, cross-currency only
liquidityUsdCents         …        // third-party DEX/bridge cost, cross only
totalRequiredUsdCents     …        // principal + every fee above
lineItems                 [5 explicit lines]
recipients[]              per-recipient route, gas, swap, liquidity, totalDebit
quoteExpiresAt            …        // re-quote at execution; gas moves
```

`lineItems` **sum exactly to `totalRequiredUsdCents`** (asserted by tests).

### 2.2 `POST /v1/payouts/batch`

* Requires an `Idempotency-Key` header (≥ 8 chars).
* Re-runs the estimate; **rejects (422)** if any recipient is invalid.
* Verifies the settled balance covers principal **+ itemised fees**, else
  **402 `INSUFFICIENT_BALANCE`** with `required`/`available` in the body.
* Saves the batch **and the full itemised receipt** (reproducible forever),
  then enqueues one job per recipient with `jobId = "<batchId>:<itemId>"`.
* Replays: same key + same payload → the original batch (HTTP 200). Same key +
  different payload → **409 `IDEMPOTENCY_CONFLICT`**. Concurrent same key →
  **409 `IDEMPOTENCY_IN_PROGRESS`**.

### 2.3 `GET /v1/payouts/:batch_id`

Returns batch status (`pending` → `processing` → `completed` /
`partially_completed` / `failed`) plus every item's tx hash and status
(`queued`, `processing`, `confirming`, `completed`, `failed`). **404** for a
batch owned by another merchant.

---

## 3. Fee model (recap, cross-referenced to Part 1)

| Line | Value |
|---|---|
| `PAYOUT_PRINCIPAL` | what recipients receive |
| `PAYOUT_FLAT` | ₹10 / $0.12 **per recipient** |
| `NETWORK_GAS` | live estimate, **per recipient / route** |
| `SWAP_PARTNER` | 0.30% × principal, **cross-currency legs only** |
| `THIRD_PARTY_LIQUIDITY` | exact DEX/bridge cost, **cross-currency legs only** |

Money is integer **bigint USD cents**; fees round **up**, nets round **down**.
Implemented in [`fees.ts`](../../src/lib/payouts/fees.ts).

---

## 4. Queue & worker (BullMQ + Redis)

The worker logic is a pure function,
[`processPayoutJob()`](../../src/lib/payouts/payout.worker.ts), and the queue is
a **port** (`QueuePort`). That keeps the unit hermetic and lets the live adapter
be added without touching business logic.

### 4.1 BullMQ adapter (the ~20 lines that go into the app)

```ts
import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { processPayoutJob } from "../src/lib/payouts/payout.worker";
import type { QueuePort, PayoutJobData } from "../src/lib/payouts/types";

const connection = new IORedis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });

export const payoutQueue: QueuePort = {
  async add(name, data, opts) {
    await new Queue("payouts", { connection }).add(name, data, opts);
  },
};

export function startPayoutWorker(deps: Omit<PayoutWorkerDeps, "executor"> & { executor: PayoutExecutor }) {
  return new Worker(
    "payouts",
    async (job) => processPayoutJob(job.data as PayoutJobData, deps),
    { connection }, // 5 attempts + exponential backoff are set at enqueue time
  );
}
```

Job options set by the service: `attempts: 5`, `backoff: { type: "exponential",
delay: 2000 }`, `jobId: "<batchId>:<itemId>"`, `removeOnComplete: 1000`,
`removeOnFail: 5000`.

### 4.2 Retry semantics (no double-spend)

* Transient errors (`timeout`, `ETIMEDOUT`, `ECONNRESET`, `429`, `5xx`, `nonce
  too low`, `replacement transaction underpriced`, …) → the worker **re-throws**,
  so BullMQ retries with exponential backoff.
* Permanent errors (bad address, tx reverted, provider rejection) → the item is
  marked `failed` and the batch is finalised.
* Idempotency: a `completed` item is a no-op; re-processing is safe.
* **No second transaction**: the executor resumes from the persisted
  `txHash`/`nonce`/`providerRef`. If an on-chain ref exists it only **observes**
  status; it never signs or submits again.

### 4.3 EVM nonce manager

[`nonce-manager.ts`](../../src/lib/payouts/nonce-manager.ts) reserves
**consecutive** nonces under a per-`(chain,address)` async lock, so parallel
workers on BSC/Polygon/Ethereum never collide. The nonce is **released only if
broadcast was never attempted**, so a retry never leaves a gap or a duplicate.

> **Multi-process note.** The lock is exact within one Node/BullMQ worker. For
> several worker processes, back `fetchPendingNonce` with an atomic Redis `INCR`
> or a Postgres `UPDATE … RETURNING` so the reservation is atomic across
> processes. (A REST nonce endpoint is *not* safe for concurrency.)

### 4.4 Tron (TRC-20 / USDT)

[`estimateTronFeeUsdCents()`](../../src/lib/payouts/execution.ts) charges only the
energy/bandwidth the hot wallet does **not** already hold, at the live sun price,
converted via the TRX price — so the estimate is as close to exact as possible
(and rounds up, conservatively).

### 4.5 Cross-currency (ChangeNOW Payout API)

[`CrossCurrencyExecutor`](../../src/lib/payouts/execution.ts) creates a ChangeNOW
payout for a leg whose currency differs from the funding currency, returns the
provider reference, and on retries **polls status instead of re-creating** the
payout. Swap + liquidity are shown to the merchant up front by the estimate.

[`PayoutExecutorRouter`](../../src/lib/payouts/execution.ts) dispatches:
different currency → cross; else Tron → tron; else EVM.

---

## 5. Signing helpers & compatibility

Web Crypto only (`globalThis.crypto.subtle`) — no `node:crypto` — so the same
module runs in the payout worker (Node) and on the edge Worker.

* `hmacSha512Hex(secret, message)` — raw HMAC-SHA512, hex.
* `canonicalJson(value)` — JSON with object keys sorted recursively (array order
  preserved). This is the form NOWPayments signs.
* `signCanonical` / `verifyCanonical` — NOWPayments-compatible
  (`x-nowpayments-sig` is HMAC-SHA512 over the key-sorted JSON).
* `signRaw` / `verifyRaw` — HMAC-SHA512 over the **exact bytes** (simpler and
  safer to verify; our preferred header).
* `timingSafeEqualHex` — constant-time digest comparison.

---

## 6. Outgoing webhooks

[`webhook.service.ts`](../../src/lib/webhooks/webhook.service.ts) sends a POST
per subscription for both families, each carrying the **complete itemised
receipt** so a merchant can reconcile without asking us for a "final settled
amount".

Headers:

| Header | Meaning |
|---|---|
| `x-ignis-signature` | HMAC-SHA512 over the exact request bytes (recommended check) |
| `x-nowpayments-sig` | HMAC-SHA512 over the key-sorted JSON (NOWPayments-compatible) |
| `x-ignis-event` | event name |
| `x-ignis-delivery` | delivery id (de-duplicate on this) |

Envelope: `{ id, event, created, livemode, data }`.

Events: `payment.confirmed`, `payment.failed`, `payout.batch.completed`,
`payout.batch.partially_completed`, `payout.batch.failed`,
`payout.item.completed`, `payout.item.failed`.

Retry policy: retry on transport error, `408`, `429` and `5xx`, with exponential
backoff (`1s × 2^(n-1)`, capped at 5 min, ≤ 6 attempts); do **not** retry other
`4xx`. Every attempt is written to a delivery log (`WebhookLog`).

### 6.1 Verifying on the merchant side (Node)

```ts
import crypto from "node:crypto";

function verify(rawBody: string, headerSig: string, secret: string): boolean {
  const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(headerSig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

For the NOWPayments-compatible header, re-sort the decoded JSON's keys and sign
that instead (use `verifyCanonical` logic).

---

## 7. Data model

The proposed schema [`prisma/proposed/transparent-payments.prisma`](../../prisma/proposed/transparent-payments.prisma)
already carries `PayoutBatch`, `PayoutItem` and `WebhookLog`. Their columns map
1:1 onto the types in [`types.ts`](../../src/lib/payouts/types.ts) (money stored
as bigint minor units; `receipt` stored as a JSON snapshot). It is **not**
applied — `prisma generate` / `db push` never see it.

---

## 8. Tests

[`scripts/payouts-test.ts`](../../scripts/payouts-test.ts) — **171 assertions**,
registered in `npm test` (now 19 files). All hermetic (no network, no Redis, no
DB, no funds):

* estimate math, flat fee × count, gas/liquidity/swap itemisation, line-item
  sum, ≤ 500 cap, every error/warning path;
* idempotency (new/replay/conflict/in-progress), insufficient balance, invalid
  batch, ownership;
* controller auth/JSON/status codes;
* nonce manager: consecutive reservation, concurrency, release-only-latest,
  reset;
* execution: fresh vs retry (no re-sign), reverted → permanent, pre-broadcast
  release, post-broadcast keep, transient classification, Tron energy fee,
  ChangeNOW create/poll, router dispatch;
* worker: confirming/completed/failed/partial, transient re-throw, idempotent
  skip, confirmation poll;
* webhooks: HMAC-SHA512 known vector, canonical sorting, timing-safe compare,
  sign/verify roundtrips, tamper rejection, header emission, retry vs no-retry,
  fan-out filtering.

---

## 9. Go-live gate (why this is not live)

Activating any of this is a financial-infrastructure change and requires:

1. **Independent specialist review** (XR-12) of the custody/refund flows, the
   fee/custody compliance position and the cross-chain risk — the operator
   cannot self-certify.
2. Additive, reversible **migrations** (with a `_prisma_migrations` baseline)
   for the proposed tables — never a destructive change to the production DB.
3. **Worker secrets** provisioning (ChangeNOW / 1inch keys, `REDIS_URL`, hot
   wallet signer) via the existing `cf:secrets` mechanism — never committed.
4. A **testnet rehearsal** (BSC/Polygon testnet + Tron Nile + ChangeNOW sandbox)
   proving batch execution, nonce behaviour under concurrency, retries and
   webhook delivery end to end.
5. Partner/legal sign-off on cross-chain auto-swaps and mass payouts.

Until then the package stays inert: not imported, not migrated, not deployed.

---

## 10. "No hidden charges" invariant

Every fee this path can ever charge is a named line item
(`PAYOUT_PRINCIPAL`, `PAYOUT_FLAT`, `NETWORK_GAS`, `SWAP_PARTNER`,
`THIRD_PARTY_LIQUIDITY`). The estimate returns the **exact total required**
before execution; the batch stores that receipt verbatim; and the webhook echoes
it back. There is no spread, no rounding in our favour beyond fees-up/net-down,
and no undisclosed partner markup.
