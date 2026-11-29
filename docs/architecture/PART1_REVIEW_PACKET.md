# Part 1 / 1B / 3 Review Packet

> **Purpose.** A single entry point for an **independent reviewer** (finance lead,
> legal counsel, blockchain security reviewer) to inspect the proposed
> transparent-payments work end to end — backend and all — without needing any
> access to secrets, the production database, or the running worker.
>
> **Status: PROPOSED / NOT WIRED.** Nothing here is imported by the live app, no
> migration is applied, no queue/Redis/partner keys exist, no contract is
> deployed, and no funds can move. Activation is gated on the review of
> **XR-12** (fees/custody/payouts) and **XR-13** (smart contracts / on-chain
> settlement) in `docs/audit/EXTERNAL_REVIEW_REGISTER.md`.

---

## 1. Where the code is

Public repository: `github.com/shiva3948384-prog/ignispayments` (default branch
`master`).

| Milestone | Branch / PR | Notes |
|---|---|---|
| Part 1 — fee & transparency engine | PR #9 (merged to `master`) | `src/lib/fee/` |
| Part 1B — mass payouts + webhooks | PR #10, branch `feat/part1b-mass-payouts-webhooks` | `src/lib/payouts/`, `src/lib/webhooks/` |
| Part 3 — contracts + cross-chain swaps | PR #11, branch `feat/part3-contracts-crosschain-swap` | `contracts/proposed/`, `src/lib/swap/` |

Everything is plain TypeScript under `src/lib/`, with hermetic tests under
`scripts/`. There is **no runtime integration** to inspect because there is none
by design (see §5).

---

## 2. How to run it locally (no secrets, no DB, no network)

```bash
git clone https://github.com/shiva3948384-prog/ignispayments.git
cd ignispayments
git checkout feat/part1b-mass-payouts-webhooks   # or master after merge

npm install

npm run typecheck        # strict TypeScript, no emit
npm test                 # 20 hermetic test files (fee 80 + payouts 171 + swap 78 assertions)
npm run fee-test         # just the fee engine
npm run payouts-test     # just the payouts + webhooks engine
npm run swap-router-test # just the cross-chain swap routing
```

Part 3's Solidity contracts live in an isolated package:

```bash
cd contracts/proposed
npm install
npm test                 # hardhat compile + 18 contract tests
```

No environment variables are required for the two packages under review; every
external dependency (gas oracle, price oracle, swap providers, EVM/Tron/
ChangeNOW clients, HTTP, store, queue, clock) is **injected**, so the tests are
deterministic and offline.

---

## 3. File map

| File | Lines | What it is |
|---|---|---|
| `docs/architecture/PART1_TRANSPARENT_PAYMENTS.md` | 235 | Part 1 design: 4 flows, routing rules, money rules, gate |
| `docs/architecture/PART1B_MASS_PAYOUTS_AND_WEBHOOKS.md` | 238 | Part 1B design: endpoints, queue, nonce, Tron, ChangeNOW, webhooks, gate, + the BullMQ adapter |
| `src/lib/fee/feeEngine.ts` | 482 | Fee & transparency engine — `computeFeeBreakdown`, `FeeBreakdownDTO` |
| `src/lib/fee/providers.ts` | 502 | Route selection + 1inch / Jupiter / ChangeNOW / gas / volume adapters |
| `src/lib/fee/index.ts` | 5 | Barrel |
| `src/lib/payouts/types.ts` | 208 | All payout types + ports (store, idempotency, balance, queue, clock, ids, executor) |
| `src/lib/payouts/fees.ts` | 200 | Batch estimate: principal + flat + gas (+ swap + liquidity) |
| `src/lib/payouts/nonce-manager.ts` | 81 | Thread-safe EVM nonce reservation |
| `src/lib/payouts/execution.ts` | 304 | EVM / Tron / ChangeNOW executors + retry classification + router |
| `src/lib/payouts/payouts.service.ts` | 167 | Idempotency, balance check, receipt save, enqueue, progress |
| `src/lib/payouts/payouts.controller.ts` | 90 | HTTP endpoints (estimate / batch / getBatch) |
| `src/lib/payouts/payout.worker.ts` | 140 | `processPayoutJob` + confirmation poll |
| `src/lib/payouts/index.ts` | 8 | Barrel |
| `src/lib/webhooks/webhook.service.ts` | 416 | HMAC-SHA512 signing, dispatch, retry, verify, envelope builders |
| `src/lib/webhooks/index.ts` | 2 | Barrel |
| `scripts/fee-engine-test.ts` | 490 | 80 assertions |
| `scripts/payouts-test.ts` | 896 | 171 assertions |
| `prisma/proposed/transparent-payments.prisma` | 244 | 7 proposed models (not applied) |
| **Total** | **~4,708** | |

**Part 3 additions (isolated):**

| File | What it is |
|---|---|
| `contracts/proposed/contracts/PaymentFeeSplitter.sol` | Non-custodial pay-in router; atomic split, EIP-712 Free Tier. |
| `contracts/proposed/contracts/BatchPayoutRouter.sol` | Multi-recipient ERC-20/native payouts; flat per-recipient fee; relayer mode. |
| `contracts/proposed/contracts/mocks/MockERC20.sol` | Test-only ERC-20. |
| `contracts/proposed/test/*.test.js` | Hardhat/ethers tests — **18 passing**. |
| `contracts/proposed/{hardhat.config.cjs,package.json,scripts/deploy.cjs}` | Isolated toolchain + dry-plan deploy scaffold. |
| `src/lib/swap/swapRouter.service.ts` | ChangeNOW v2 + 1inch routing; separated fee lines. |
| `scripts/swap-router-test.ts` | **78** hermetic assertions. |
| `docs/architecture/PART3_CONTRACTS_AND_CROSSCHAIN_SWAP.md` | Part 3 design, invariants, limits, gate. |

---

## 4. What the reviewer should scrutinise

### 4.1 Money math (Part 1 — `feeEngine.ts`)
- Fees round **up**, nets round **down**; all money is integer `bigint` minor
  units (no floats). *Question: is fee-up/net-down the correct and disclosed
  rounding direction?*
- Free tier: 0% to ₹5,00,000/month, then 0.30% on the **excess only**. Pro:
  flat 0.30%. *Question: is the volume cap accounting correct and auditable?*
- Every cost is a **separate line item** (gas / liquidity / swap-partner /
  gateway / payout-flat); line items sum exactly to the total.

### 4.2 Estimate & batch API (`fees.ts`, `payouts.service.ts`, `payouts.controller.ts`)
- `estimate` is pure (no state); `batch` requires an `Idempotency-Key` and
  verifies the settled balance covers principal **+ itemised fees**.
- *Question: is the balance check against the right ledger, and is the
  "settled balance" definition correct?*
- *Question: is storing the *estimate* as the immutable receipt correct when gas
  can move between estimate and execution?* (current design: the merchant is
  quoted, then **re-quoted at execution**; see §5 gap 3.)

### 4.3 Payout execution & signing (`execution.ts`, `nonce-manager.ts`, `payout.worker.ts`)
- Nonces are reserved **consecutively** under a per-(chain,address) lock and
  released **only if broadcast was never attempted**.
- A persisted `txHash`/`nonce`/`providerRef` is only **observed** on retry; it is
  never re-signed. A `completed` item is an idempotent no-op.
- Transient vs permanent error classification drives retry vs terminal failure.
- *Question: is the hot-wallet key custody model acceptable, and is the
  single-process nonce lock sufficient (multi-process needs Redis/DB atomics)?*
- *Question: are the transient-error matchers safe, and is the retry cap
  adequate?*

### 4.4 Cross-chain (ChangeNOW)
- A leg whose currency/network differs from the funding currency goes through
  ChangeNOW; swap-partner (0.30%) and third-party liquidity are itemised.
- *Question: is refund handling on a failed exchange correct and disclosed?*

### 4.5 Webhooks (`webhook.service.ts`)
- `x-nowpayments-sig` = HMAC-SHA512 over key-sorted JSON (NOWPayments
  compatible); `x-ignis-signature` = HMAC-SHA512 over exact bytes.
- Constant-time comparison; retry on transport error / 408 / 429 / 5xx, no retry
  on other 4xx; both Pay-Ins and Payouts carry the full receipt.
- *Question: is the signing scheme sufficient (no timestamp/replay window)?*
  **Known gap:** there is no timestamp/replay protection yet — see §5 gap 4.

### 4.6 Compliance & disclosure
- Non-custodial/hybrid semantics, tiered pricing, cross-chain auto-swaps and
  mass payouts are **legal + financial** questions, not engineering ones.
- *Question: is the custody/refund disclosure honest, and is the fee/custody
  model compliant for India?*

### 4.7 Smart contracts & cross-chain swaps (Part 3)
- `PaymentFeeSplitter`: `gatewayFee = ceil(amount·bps/10_000)`, merchant =
  `amount − fee`, hard cap 100 bps. *Question: is fee-up/no-dust correct, is the
  single `backendSigner` model for Free Tier acceptable, and is the EIP-712
  replay/expiry guard complete?*
- `BatchPayoutRouter`: flat fee per recipient, `ReentrancyGuard`, 500 cap,
  length checks, and relayer batches bound to an EIP-712 `BatchAuth` over the
  exact `recipients[]/amounts[]`. *Question: can a relayer move funds the
  merchant did not sign for, and is the array-hash binding collision-safe?*
- Swap service: `networkGasFee` / `liquidityProviderFee` / `gatewayFee` are
  separate and sum to the total; `lineItems` reconcile. *Question: is the
  ChangeNOW partner `linkId` commission double-charging alongside the explicit
  0.30% (policy must pick one), and is the liquidity-fee derivation
  (`fromUsd − toUsd − gas`) honest for volatile pairs?*
- **Both contracts are UNAUDITED.** Contract-addressed risks (reentrancy,
  signature replay, native-transfer griefing, admin-key compromise) are exactly
  what XR-13 must assess.

---

## 5. What is deliberately NOT implemented (activation gaps)

These are the exact items between "tested code" and "live", so a reviewer can
scope the activation:

1. **Route wiring** — no Next route handlers call the controller; no API-key
   middleware is bound to it.
2. **Queue** — no `bullmq`/`ioredis` dependency, no `REDIS_URL`; the BullMQ
   adapter is documented (Part 1B doc §4.1) but not added.
3. **Receipt vs execution re-quote** — the estimate is stored as the receipt;
   execution-time re-quoting/price-drift handling is not yet enforced.
4. **Webhook replay protection** — no timestamp + tolerance window yet.
5. **Migrations** — the proposed Prisma models are staged in
   `prisma/proposed/`; not applied, no `_prisma_migrations` baseline.
6. **Secrets** — no ChangeNOW / 1inch keys, no hot-wallet signer, no Redis URL
   provisioned.
7. **Testnet rehearsal** — no live run on BSC/Polygon testnet + Tron Nile +
   ChangeNOW sandbox.
8. **Persistence of `WebhookLog`** — the log store is a port; the DB writer is
   not written.

**Part 3-specific gaps:**

9. **Contract audit** — `PaymentFeeSplitter` / `BatchPayoutRouter` are
   unaudited; a chain-security reviewer must assess them (XR-13).
10. **Testnet rehearsal** — no deployment to BSC/Polygon testnet or Tron Nile,
    and no ChangeNOW sandbox order; on-chain split amounts/events unverified.
11. **Provider keys & accounts** — no ChangeNOW key/`linkId`, no 1inch key; no
    per-chain deployment address book.
12. **Fee policy choice** — the explicit 0.30% gateway fee and the ChangeNOW
    partner commission must not both apply; the live policy is undecided.
13. **Swap wiring** — no route handler or checkout imports `src/lib/swap/`; no
    backend signs Free-Tier or relayer authorizations yet.

---

## 6. Gate

No row in `EXTERNAL_REVIEW_REGISTER.md` is resolved by this packet. XR-12 and
XR-13 stay `EXTERNAL_REVIEW_REQUIRED`; the packages stay unwired, unmigrated,
undeployed and — for the contracts — unaudited until an independent review signs
off, followed by a testnet rehearsal.
