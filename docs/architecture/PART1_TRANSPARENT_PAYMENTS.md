# Part 1 — Transparent Payments: Architecture, Data Model & Fee Engine

> **STATUS: PROPOSED — NOT WIRED, NOT DEPLOYED, REVIEW-GATED.**
>
> This document and the code it references (`src/lib/fee/*`,
> `prisma/proposed/transparent-payments.prisma`) are a **design artefact**. They
> describe a target model that is *different* from the live IgnisPayments
> product. Nothing here is imported by the running app, no database migration
> has been applied, and **no production change may ship from this document
> alone**.
>
> Moving this model into production is a **financial-infrastructure change** and
> stays **BLOCKED** until an **independent specialist review** signs it off
> (see `docs/audit/EXTERNAL_REVIEW_REGISTER.md`, XR-12). The operator cannot
> self-certify this gate.

## 0. Why this is isolated

The requested model changes things that are currently live and load-bearing:

| Area | Live IgnisPayments (today) | This proposal |
|---|---|---|
| Custody | **Custodial** (deposits consolidate to an operator wallet) | Hybrid / non-custodial settlement |
| Supported coins | 18 curated currencies | 350+ via cross-chain partner |
| Settlement | USDT-BEP20 only | Any-to-any auto-swaps |
| Gateway fee | Buyer-side gas+swap buffer; **5% withdrawal commission** | Free (0% to ₹5L/mo) → 0.30% gateway; Pro ₹699/mo 0.30% |
| Withdrawals | 5% commission, min $1 | Mass Payouts: ₹10/receiver + gas |
| Money model | `String` fixed-decimal on `Payment` | Integer **minor-unit** `bigint` (USD cents) |

Because these are business rules and custody semantics — not just code — the
change cannot be "just deployed". It is prepared here, in full, so that after
review the integration is a **mechanism**, not a rewrite.

## 1. Product model: "actual, no hidden charges"

Money only leaves a customer/merchant once every cost component is a **named,
stored, itemised line**:

1. **Blockchain network gas fee** — paid to the network, never to us.
2. **Third-party liquidity / DEX cost** — the real spread + price impact charged
   by 1inch / Jupiter / ChangeNOW. Never marked up.
3. **Swap-partner fee** — our transparent 0.30% on auto-swaps.
4. **Gateway platform fee** — 0% within the free-tier cap, then 0.30%; Pro flat
   0.30%.
5. **Payout flat fee** — ₹10 (~$0.12) per recipient.

**Hard rule:** no fee may be hidden inside an exchange rate. The `rate` shown to
a user is the provider's mid rate; every margin is an explicit line. The
receipt (`FeeBreakdownDTO`) is self-checking: the line items must sum **exactly**
to the total, and `net = gross − fees`.

## 2. End-to-end routing flows

Two layers decide a route:

- **Asset/chain layer** — where the buyer's coin lives and where the merchant
  wants value.
- **Route layer** — which execution path moves value: (a) direct, (b) same-chain
  DEX, (c) cross-chain partner, (d) payout.

```
                        ┌────────────────────────┐
 merchant request  ───► │  Router (routeFor())   │
 (price, pay_currency,   └───────────┬────────────┘
  target, recipients)               │
        ┌───────────────┬───────────┼────────────────┬─────────────────┐
        ▼               ▼           ▼                ▼                 ▼
   (a) DIRECT      (b) SAME-CHAIN  (c) CROSS-CHAIN  (d) PAYOUT
   payin = target   1inch / Jupiter  ChangeNOW      mass payout
   no swap           same-chain DEX  350+ coins     batch + gas
        │               │                │                │
        └───────────────┴────────────────┴────────────────┘
                                  │
                        ┌─────────▼──────────┐
                        │  FeeEngine         │  ← every cost a line item
                        │  computeFeeBreakdown│
                        └─────────┬──────────┘
                                  ▼
                         FeeBreakdownDTO (itemised receipt)
```

Route selection (`routeFor`) is pure and deterministic:

- `intent = PAYOUT` → **(d)**.
- `chainOf(from) !== chainOf(to)` → **(c)** cross-chain.
- same chain, family `solana` → **(b)** Jupiter.
- same chain, family `evm` → **(b)** 1inch.
- `from === to` → **(a)** direct (no swap leg; liquidity + swap-partner = 0).

### 2a. Direct same-currency pay-in (BSC, Polygon, Tron, Solana)

```
Buyer            Gateway API              Watcher/Chain            Ledger
  │  POST /v1/invoice {price, pay_currency}  │                        │
  │─────────────────────────────────────────►│                        │
  │                    │ derive deposit addr (unique index)            │
  │                    │ feeEngine.computeFeeBreakdown(PAYIN, direct)  │
  │                    │ gases = oracle(chain); swap legs = 0          │
  │                    │ enforce dynamic minimum                       │
  │   {pay_address, pay_amount, fee_breakdown}│                        │
  │◄─────────────────────────────────────────│                        │
  │  send exact on-chain amount              │                        │
  │─────────────────────────────────────────►│ detect tx              │
  │                    │                      │ wait min_confirmations │
  │                    │                      │ final → finished ─────►│ credit
  │                    │                      │                        │ net = gross − Σfees
  │                    │                      │                        │
  │                    │◄── consolidation/sweep (existing engine) ─────│
  │   IPN webhook (signed, echoes fee_breakdown)                       │
  │◄─────────────────────────────────────────│                        │
```

Steps:
1. `POST /v1/invoice` with `price_amount`/`price_currency` (USD), `pay_currency`,
   `ipn_callback_url`, optional `order_id`, `success_url`, `cancel_url`.
2. Derive a **unique** deposit address + derivation index (existing wallet
   engine). Set `expires_at`.
3. `computeFeeBreakdown(intent=PAYIN)`:
   - `NETWORK_GAS` from the chain gas oracle (itemised; paid to network);
   - liquidity / swap-partner = `0` (same asset, no swap);
   - `GATEWAY` = tier rule (Free cap / Pro);
   - **dynamic minimum** enforced (see §4).
4. Return `pay_address`, `pay_amount`, and the full `fee_breakdown`.
5. Watcher detects the inbound tx; waits `min_confirmations` for the coin.
6. On finality → `finished`; credit merchant ledger with `net`.
7. Optional sweep/consolidation into the settlement wallet (existing engine).
8. Deliver the signed IPN, echoing the **same** `fee_breakdown`.

### 2b. Same-chain DEX swap (1inch on EVM, Jupiter on Solana)

Used when the merchant wants value in a **different coin on the same chain**
(e.g. buyer pays MATIC on Polygon, merchant wants USDC on Polygon), or when a
"pay with any coin" option is offered on one chain.

1. Router picks 1inch (EVM) or Jupiter (Solana) by `chainOf(asset)`.
2. `SwapQuoteProvider.quote()` returns the **raw** provider quote:
   `dstAmount` (out), `priceImpact`, estimated gas.
3. `computeFeeBreakdown(intent=SWAP)` derives, as separate lines:
   - `THIRD_PARTY_LIQUIDITY` = `value_in(mid) − value_out(mid)` (spread + impact);
   - `SWAP_PARTNER` = **0.30%** of gross;
   - `NETWORK_GAS` from oracle (or the route's own gas estimate).
4. Quote is **short-lived** (`ttlSeconds`, default 60s). Confirmation **must
   re-quote**, because gas and pool state move.
5. At execution the swap calldata is built with our partner/referrer fee
   (1inch `fee`, Jupiter platform fee) so the 0.30% is charged on-chain and
   visible — not skimmed from the rate.
6. **Slippage guard**: reject if `priceImpact` exceeds a configured `maxBps`;
   enforce an on-chain `minOut`.
7. Idempotency: the `quote_id` is stored; a claim row prevents a double swap.
8. On confirmation, credit the merchant the swapped value.

### 2c. Cross-chain 350+ coin swap (ChangeNOW Partner API)

Used when `from` and `to` live on **different chains**, or for coins we do not
natively derive.

1. Router picks ChangeNOW (`exchange` flow).
2. `POST /v2/exchange` with `fromCurrency`, `toCurrency`, `fromAmount`,
   `flow=standard|fixed-rate`, and `payoutAddress` = our forwarding address.
3. ChangeNOW returns an **inbound address**, an estimated out amount, and a
   `transactionId`/`rateId`.
4. Itemised receipt: `THIRD_PARTY_LIQUIDITY` = `value_in(mid) − value_out(mid)`;
   `SWAP_PARTNER` = our **ChangeNOW partner commission** (configured in their
   dashboard) surfaced as a line — never folded into the quoted rate;
   `NETWORK_GAS` where applicable.
5. Funds land at ChangeNOW; it swaps and forwards; status is confirmed by
   polling `GET /v2/transaction/{id}` and/or ChangeNOW's IPN.
6. **Refund safety:** store the provider **refund address** so a failed exchange
   can return funds to the merchant — essential to the "no hidden loss" promise.
7. Reconciliation: `transactionId` + expected vs received amounts recorded.

### 2d. Mass Payouts

1. Merchant submits a batch (CSV/JSON): `recipients[]` each with `amount`,
   `asset`, `chain`, `address`.
2. Fee engine runs **per recipient**: flat ₹10 (~$0.12) + network gas for that
   chain. Batch totals: `merchant_total_debit = Σ gross + Σ fees`.
3. Balance check: the merchant's settled balance must cover the batch, else the
   batch is **rejected whole** (fail-closed).
4. `PayoutBatch` + `PayoutItem[]` rows created (`pending`).
5. A payout worker processes items:
   - EVM: batch many transfers into one multi-send tx where possible, to
     amortise gas across recipients;
   - UTXO/other: one tx per recipient.
6. Each item gets its own `txid`/`status`; a single bad recipient does **not**
   fail the batch.
7. IPN per item and a batch-completion IPN are delivered.

## 3. Data model (proposed)

Full DDL: `prisma/proposed/transparent-payments.prisma` (Postgres). Summary:

| Model | Purpose | Key columns |
|---|---|---|
| `Merchant` | API identity + tie to subscription | `id`, `email`, `api_key_hash` |
| `Subscription` | Free vs ₹699 Pro, billing period | `plan`, `status`, `current_period_*` |
| `MonthlyVolumeTracker` | Real-time INR pay-in volume per month (the ₹5L cap) | `merchant_id`, `period`, `payin_volume_minor` |
| `Invoice` | One pay-in, with **itemised** money columns + DTO snapshot | `gross_amount`, `network_gas_fee`, `swap_provider_fee`, `gateway_fee`, `net_merchant_amount`, `fee_breakdown` (JSON) |
| `PayoutBatch` | A mass-payout submission | `total_gross`, `total_fees`, `status` |
| `PayoutItem` | One recipient inside a batch | `amount`, `chain`, `address`, `txid`, `status` |
| `WebhookLog` | Outbound IPN attempts + inbound provider events | `event`, `url`, `payload`, `status`, `attempts` |

**Money representation:** integer **minor units** (`bigint`) are the canonical
form in the fee engine (`USD cents`). In the database, amounts are stored as
`Decimal(38, 18)` (string-safe, no float) with an explicit currency where the
unit is not implied. The exact receipt returned to the caller is snapshotted in
`Invoice.fee_breakdown` (JSON) so the numbers shown are always reproducible.

## 4. Dynamic minimum (dust protection)

A gross amount below the route's minimum is **rejected** (never silently
accepted), so a micro-payment can never be eaten by gas. The engine computes:

```
minRequired = max(
    ceil( (minNet + fixedCosts) * 10000 / (10000 − variableBps) ),   // net floor
    gasCost * GAS_SAFETY_MULTIPLE,                                    // gas floor
    1
)
```

where `fixedCosts = gas + liquidity + payoutFlat`, `variableBps` = the sum of
percentage fees on the route, and `GAS_SAFETY_MULTIPLE = 3`. Result: a pay-in
must be worth at least ~3× its own gas, and must net the merchant a floor.

## 5. `FeeBreakdownDTO` (the receipt)

Returned for every quote and echoed on the webhook. Contract:

- `lineItems[]` — one per category (`NETWORK_GAS`, `THIRD_PARTY_LIQUIDITY`,
  `SWAP_PARTNER`, `GATEWAY`, `PAYOUT_FLAT`), each with `amount`, `payer`, and a
  human label. Zero-valued lines are still present for clarity.
- `totals` — same components aggregated, plus `totalFees`,
  `netMerchantAmount`, and (payouts) `merchantTotalDebit`.
- `direction` — `CREDIT` (pay-in/swap) or `DEBIT` (payout).
- `minimum` — required amount, whether it was met, and the reason if not.
- `humanReadable[]` — the exact lines shown to the user.
- **Invariant:** `Σ lineItems == totals.totalFees`, and
  `net = gross − variableFees − gas`. Enforced by tests.

## 6. Unit & rounding rules

- All arithmetic is `bigint`; **no floats** anywhere on the money path.
- Fees round **up**; net/recipient rounds **down** (merchant never short-changed).
- `usdCents ↔ INR paise` uses an explicit `usdToInrMicro` rate carried in the
  request and echoed in the DTO (so a receipt can be reproduced exactly).

## 7. Files

| Path | Role |
|---|---|
| `src/lib/fee/feeEngine.ts` | Pure fee/transparency engine + DTO |
| `src/lib/fee/providers.ts` | Route selection + gas/DEX/ChangeNOW/volume adapters |
| `src/lib/fee/index.ts` | Barrel export |
| `prisma/proposed/transparent-payments.prisma` | Proposed Postgres schema (not applied) |
| `scripts/fee-engine-test.ts` | Hermetic unit tests (`npm test`) |

## 8. Pre-go-live gate (what must happen before any deploy)

1. **Independent review** of this model (XR-12): custody/non-custodial
   semantics, fee disclosure, cross-chain refund safety, AML.
2. **Legal/compliance** confirmation of the new fee tiers and the non-custodial
   claim (XR-05, XR-07).
3. **Partner agreements** live: 1inch/Jupiter keys, ChangeNOW partner account +
   commission config.
4. **Migration plan** (additive, reversible) and the `_prisma_migrations`
   baseline stamped, in a maintenance window.
5. **Secrets** provisioned as Worker secrets (never committed).
6. Reconciliation + refund runbooks updated and rehearsed on testnet.
7. Rollback verified (`docs/deployment/ROLLBACK_PLAN.md`).

Until all of the above hold, the live product and its business rules are
**unchanged**.

## 9. Running the tests

```
npm run typecheck        # engine + providers are type-checked
npm test                 # includes scripts/fee-engine-test.ts (hermetic)
```

Nothing here makes a network call, touches a database, or moves funds.
