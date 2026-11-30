# Checkout Validation

Scope: the **live** checkout/pricing path today, compared against the selected policy, plus the tests that exercise it. This is a **read-only** review: the live pricing was not changed.

Files:
- `src/lib/pricing.ts` — live quote engine (`quotePayment`, `estimateGasUsd`).
- `src/lib/settlement.ts` — live commission / email exemption / swap default.
- `src/app/api/v1/estimate/route.ts` — public quote endpoint.
- `src/app/pay/[id]` — buyer checkout (renders the quote).
- `src/lib/payments.ts`, `src/lib/payment-uri.ts` — invoice normalisation + wallet URI.

---

## 1. How the live quote is computed

`quotePayment(currency, baseUsd, options)` (`pricing.ts:411`):

1. `swapFeeBps = options.swapFeeBps ?? getSwapBps()` (`:427-428`).
2. `gasUsd = options.gasUsd ?? FIXED_GAS_USD` (`:431`) — **default is the fixed $0.01**, even though a live estimator (`estimateGasUsd`, `:313`) exists.
3. `swapUsd = currency.id === "USDT.BEP20" ? 0 : base * swapFeeBps / 10_000` (`:435`) — the settlement coin pays **no** swap fee; every other coin does.
4. Convert USD fees to the buyer's coin and **`ceil`** with an epsilon so the buyer is never under-charged (`:360-362`).
5. `total = baseCoin + gasCoin + swapCoin` (`:440`); `totalUsd = base + gas + swap` (`:443`).

The merchant is credited the **list price**; the gas + swap fees the buyer pays stay with the operator as the conversion buffer (`settlement.ts:7-12`).

## 2. Live vs selected policy

| Item | Live value | Selected policy | Verdict |
|---|---|---|---|
| Withdrawal commission | **5%** (`settlement.ts:25`) | **0%** | **CONFLICT (F-01)** |
| Swap fee | **0.50%** default (`settlement.ts:41`) | **0.30%**, once | **CONFLICT (F-02)** |
| Buyer gas | **fixed $0.01** (`pricing.ts:97,431`) | live/estimated gas | **CONFLICT (F-03)** |
| Email exemption | hardcoded `agarwalnaman240@gmail.com` → 0% (`settlement.ts:32`) | none in policy | **CONFLICT (F-04)** |
| Gateway fee on pay-in | none (fee is taken at withdrawal) | 0% to ₹5L then 0.30% | **DIFFERENT MODEL (F-05)** |
| Swap double charge | impossible live (no separate gateway fee) | 0.30% once | consistent in *intent* |
| Rounding | `ceil` (never under-charge) | `ceil` | consistent |
| Integer math | live uses `bigint` units for amounts (`parseUnits`/`formatUnits`) but the **quote** math is `Number` USD (`pricing.ts`) | integer minor units (`bigint`) everywhere | **DIFFERENT (see F-17)** |

### F-17 — live quote math is floating-point USD

`pricing.ts` computes `swapUsd = (base * swapFeeBps) / 10_000` and the coin conversion in IEEE-754 `Number`, then `Math.ceil`s the coin units. The **ledger** amounts are integer (`bigint`), but the **quote** is float. For a quote this is tolerable because the final coin amount is ceiled, but it is not the bigint-only guarantee the selected policy makes. Before the two systems are unified, the quote must move to integer minor units. Severity: **Medium** (no under-charge observed; risk is a last-digit discrepancy between quote and invoice).

## 3. What the tests prove

| Suite | Assertions | Relevant coverage |
|---|---|---|
| `scripts/checkout-test.ts` | **61** | base-unit parsing (1 ETH, 1 satoshi, 12.5 USDT, garbage→0), BIP21/EIP-681/TRON/Solana/TON URIs, QR amount support per chain, explorer URLs, poll-throttle + manual-floor scheduling, terminal states never re-scanned |
| `scripts/pricing-test.ts` | **30** | USDT base/no-swap, gas in coin, total = base+gas; USDC 1% swap; BTC gas+swap; ETH rounds up; LINK throws without a price; **flat gas is $0.01**; **default swap is 0.50%**; **commission is 5%**; withdrawal split exact; **email exemption**; zero-commission path |
| `scripts/tolerance-test.ts` | **11** | under-amount within tolerance accepted, below tolerance partially paid, exact finished, overpaid, expiry, credit excludes gas+swap, received below fees → zero credit |
| `scripts/features-test.ts` | **38** | `evaluatePayment` status matrix (waiting/confirming/finished/partially_paid/underpaid/expired), overpay, refundable units |

These suites **encode the live behaviour** (5%, 0.50%, $0.01, email exemption). They pass **because** the live behaviour is unchanged. When the selected policy replaces live pricing, these expectations must be updated **deliberately** as part of that approved change — not weakened by this audit.

## 4. Checkout correctness properties confirmed

- **Rounding never under-charges:** `Math.ceil(raw - 1e-6)` (`pricing.ts:362`), verified by `pricing-test` "ETH rounds up".
- **Settlement coin pays no swap fee:** `USDT.BEP20` → `swapUsd = 0` (`pricing.ts:435`), verified.
- **Merchant credited list price:** gas+swap are excluded from the credit (`tolerance-test` "gas + swap are excluded from the credit").
- **Over-refund impossible:** `refundableUnits = net − refunded` clamped at 0 (`refunds.ts:43-47`), verified by `features-test`.
- **Expiry honoured:** `tolerance-test` "expired + below tolerance → underpaid", "expired + within tolerance → still accepted".
- **Minimums:** `seo-test` confirms invoice minimum **$0.10** and withdrawal minimum **$1**, and that the pricing page distinguishes them.

## 5. Gaps / non-claims

- The live checkout is **not** wired to the selected fee engine; there is no gateway-fee line, no monthly cap, no plan, no itemised receipt.
- There is no integer-only quote path; F-17 applies.
- The email exemption is a **source constant**, not a database rule, so it cannot be audited or revoked without a deploy. It must be replaced by an operator-visible record before any pricing migration.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**