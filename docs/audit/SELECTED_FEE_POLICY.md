# Selected Fee Policy

This document states the **exact** fee model this audit validates, in isolation, against the proposed engine (`src/lib/fee/feeEngine.ts` + `src/lib/audit/simulationPolicy.ts`). It does **not** describe what the live app currently charges — that mismatch is in `CHECKOUT_VALIDATION.md` and is a release blocker.

All money is integer minor units: **INR paise** and **USD cents** (`bigint`). No `float` participates in a fee computation.

---

## 1. The model

| Flow | Charge | Unit | Notes |
|---|---|---|---|
| **Pay-in — Free plan** | **0%** gateway fee while cumulative monthly pay-in volume ≤ **₹5,00,000** | — | Setup fee **₹0**, monthly fee **₹0** |
| **Pay-in — Free plan, above the cap** | **0.30%** on the **excess only** | gateway | Never on the first ₹5,00,000 |
| **Pay-in — Pro plan** | **0.30%** on all volume **+ ₹699/month** | gateway + subscription | ₹699 is **PROVISIONAL** until the operator confirms |
| **Swap / exchange** | **0.30%** — **exactly one** mechanism (the swap-partner fee) | swap-partner | The gateway fee is **zero on a swap**; charging both would be 0.60% |
| **Mass payout — flat** | **₹10 per recipient** (= **$0.12** at the reference FX) | per-recipient | Independent of amount and chain |
| **Mass payout — gas** | **live/estimated** network gas, itemised per recipient | variable | Never a fixed $0.01 |
| **Mass payout — third-party liquidity** | **only if a swap/exchange actually occurs**, itemised | variable | Direct same-asset payout pays none |
| **Mass payout — swap-partner** | **0.30%** of the swapped principal, **only** on a cross-currency leg | swap-partner | Direct legs pay none |
| **Withdrawal** | **0%** gateway commission | — | The selected model does **not** take 5% at withdrawal |
| **Refund** | principal only | — | No gateway fee is re-charged on a refund |

### Explicitly excluded (legacy, live-only)

These live values are **not** part of the selected policy and must not be combined with it:

| ID | Legacy value | Location |
|---|---|---|
| `LEGACY-WITHDRAWAL-5PCT` | 500 bps (5%) withdrawal commission | `src/lib/settlement.ts:25` |
| `LEGACY-SWAP-0.5PCT` | 50 bps (0.50%) swap fee | `src/lib/settlement.ts:41` |
| `LEGACY-FIXED-GAS-0.01` | $0.01 per invoice | `src/lib/pricing.ts:97` |
| `LEGACY-EMAIL-EXEMPTION` | hardcoded 0% email allowlist | `src/lib/settlement.ts:32` |
| `LEGACY-DUPLICATE-COMMISSION` | pay-in swap fee **+** withdrawal commission **+** gateway | combined |

The register lives in `src/lib/audit/simulationPolicy.ts:34-60` (`LEGACY_CONFLICTS`) and is asserted by `scripts/audit/fee-policy-validation.ts`.

---

## 2. Free-tier boundary — exact behaviour

Reference FX used by the proof: **1 USD = 80 INR** (so ₹5,00,000 = 625,000 USD cents = $6,250).

| Invoice | Volume already used | Free part | Chargeable | Gateway fee |
|---|---|---|---|---|
| $6,249.99 (624,999¢) | 0 | all | ₹0 | **0** |
| **$6,250.00 (625,000¢)** | 0 | all | ₹0 | **0** — cap is **inclusive** |
| $6,250.01 (625,001¢) | 0 | ₹5,00,000 | **₹0.80** | **1 paise** (0.30% of ₹0.80 rounds **up**) |
| $7,000 (700,000¢) | 0 | ₹5,00,000 | ₹60,000 | **₹180** = 225 cents |
| $100 (10,000¢) | ₹5,00,000 (at cap) | ₹0 | ₹8,000 | **₹24** = 30 cents |
| $1 (100¢) | ₹4,99,999.99 (1 paise left) | ₹0.01 | ₹79.99 | **1 cent** (rounds up) |

Rounding is **always up** (`ceilDiv`), so the gateway never under-charges. The proof asserts each row in `fee-policy-validation.ts:64-112`.

### Where the boundary is enforced

- `FREE_MONTHLY_CAP_INR_PAISE = 50_000_000n` (`feeEngine.ts:188`).
- `payinFee()` in `simulationPolicy.ts:109-150`: `freePart = min(invoice, remainingFree)`; `chargeable = invoice - freePart`.
- `computeFeeBreakdown()` in `feeEngine.ts:353-384`: identical logic on the INR side, then converted to USD cents with `inrPaiseToUsdCents`.

### Pre-invoice vs post-invoice allowance

- `remainingFreeInr` = allowance **before** this invoice (baseline contract; tests expect `50000000` and `500`).
- `remainingFreeAfterInr` = allowance **after** this invoice = `remainingFreeInr - freePart`.

Both are returned (`feeEngine.ts:491, :520`) so a receipt can honestly say both "you have ₹X left now" and "you will have ₹Y left after this".

---

## 3. Monthly reset

- The period key is `YYYY-MM` in **UTC** (`monthPeriod`).
- A new month reads a **fresh row** and therefore starts at **₹0 used** (`fee-policy-validation.ts:114-130`): November `23:59:59Z` reads the November row; December `00:00:01Z` reads zero.
- Production must store volume per `(merchantId, period)` with a uniqueness constraint (the proposed `MonthlyVolumeTracker @@unique([merchantId, period])`).

## 4. Concurrency

A production volume counter must be updated atomically. The proof models this with a serialised `AtomicVolume` and asserts that N concurrent invoices neither lose nor double-count paise (`fee-policy-validation.ts` concurrency group). The proposed schema's unique `(merchantId, period)` is the storage-level guarantee.

## 5. FX behaviour (₹10 → USD drift)

- The flat payout fee is defined in **INR** (₹10) and converted with `inrPaiseToUsdCents` at the **quote-time** FX. At 1 USD = 80 INR, ₹10 = **12 cents**. At 1 USD = 83 INR, ₹10 = **13 cents** (rounds up).
- The fee is locked at quote time; a later FX move does not retroactively change a saved receipt.
- Gas and third-party liquidity are already USD-denominated from the provider/oracle and are not re-converted.

## 6. Fee separation invariant

Every quote returns `lineItems` whose `amountUsdCents` **sum exactly** to `totalFees` (`sumLineItems` asserted in every group). No fee is hidden inside an FX rate or a swap rate. The five line codes are:

`PAYOUT_PRINCIPAL`, `PAYOUT_FLAT`, `NETWORK_GAS`, `SWAP_PARTNER`, `THIRD_PARTY_LIQUIDITY` (payouts) and `GATEWAY`, `NETWORK_GAS`, `SWAP_PARTNER`, `THIRD_PARTY_LIQUIDITY` (pay-ins/swaps).

## 7. What is still unverified

| Item | Status |
|---|---|
| **GST** treatment of the gateway/partner fee | **UNVERIFIED** — tax counsel required |
| **TDS** (India withholding) on fees/payouts | **UNVERIFIED** — tax counsel required |
| **VAT** (non-India jurisdictions) | **UNVERIFIED** — tax counsel required |
| **₹699 Pro price** | **PROVISIONAL** — operator must confirm before activation |
| Whether the selected model replaces, or coexists with, live pricing | **OPERATOR DECISION** — see XR-12 |

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**