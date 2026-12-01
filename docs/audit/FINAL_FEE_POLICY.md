# FINAL — Selected fee policy

**Status:** implemented in the isolated fee engine (`src/lib/fee/feeEngine.ts`,
`src/lib/payouts/fees.ts`) and enforced by `scripts/audit/pricing-consistency.ts`.
The live legacy pricing modules still carry older values and remain
**LIVE-BLOCKED** (see `FINAL_UNRESOLVED_RISKS.md`).

| Item | Policy | Source of truth | Verified by |
|---|---|---|---|
| Free setup fee | ₹0 | `feeEngine.ts` | `pricing-consistency.ts` |
| Free monthly subscription | ₹0 | `feeEngine.ts` | `pricing-consistency.ts` |
| Free gateway fee | 0% up to ₹5,00,000 / month; **0.30%** on the excess only | `FREE_MONTHLY_CAP_INR_PAISE = 50_000_000`, `GATEWAY_BPS = 30` | boundary tests below |
| Pro gateway fee | **0.30%** on the whole amount | `GATEWAY_BPS = 30` | `pricing-consistency.ts` |
| Pro monthly subscription | **₹699 — PROVISIONAL** | `PRO_MONTHLY_FEE_INR_PAISE = 69_900`, `PRO_MONTHLY_FEE_PROVISIONAL = true` | operator confirmation pending |
| Swap partner fee | **0.30%**, charged **exactly once** | `SWAP_PARTNER_BPS = 30` | "swap has one 0.30% mechanism" test |
| Swap network gas | variable, itemised | `payouts/fees.ts` | — |
| Swap third-party liquidity | variable, itemised | `payouts/fees.ts` | — |
| Mass-payout platform fee | **₹10 per recipient** at quote-time FX, rounded up | `PAYOUT_FLAT_FEE_INR_PAISE = 1_000` | `pricing-consistency.ts` |
| Mass-payout network gas | variable, itemised | `payouts/fees.ts` | — |
| Mass-payout third-party exchange | only when an exchange actually occurs | `payouts/fees.ts` | — |
| Withdrawal gateway commission | **0%** | selected policy | `pricing-consistency.ts` |
| Refund principal | documented selected policy | `refunds.ts` / policy | — |
| GST | `TAX_POLICY_UNVERIFIED` | `simulationPolicy.ts` | — |
| TDS | `TAX_POLICY_UNVERIFIED` | `simulationPolicy.ts` | — |
| VAT | `TAX_POLICY_UNVERIFIED` | `simulationPolicy.ts` | — |

## Free-plan monthly-volume boundaries

Expected gateway fee (excess only, rounded up to the paise):

| Monthly volume | Free-plan gateway fee |
|---|---|
| ₹0 | ₹0 |
| ₹100,000 | ₹0 |
| ₹400,000 | ₹0 |
| ₹499,999 | ₹0 |
| ₹500,000 | ₹0 |
| ₹500,001 | ₹0.01 (0.30% of the ₹1 excess, rounded up) |
| ₹600,000 | ₹300 |
| ₹1,000,000 | ₹1,500 |

Pro plan, ₹100,000 volume → **₹300** gateway fee (excludes the ₹699 subscription
and any other applicable cost).

## ₹10 payout fee — no `$0.12` fallback (F-16)

* `PAYOUT_FLAT_FEE_INR_PAISE = 1_000` is the authoritative fee.
* It is converted at the **quote-time** FX (`fxMicro`, micro-INR per USD) and
  rounded **up**: ₹10 at ₹80/USD → 13¢; at ₹83/USD → 13¢; at ₹90/USD → 12¢;
  at ₹100/USD → 10¢. The INR amount is invariant.
* `PAYOUT_FLAT_FEE_USD_CENTS = 12n` exists only as a **deprecated declaration**;
  a source scan proves there is **no arithmetic use**.
* Missing / zero / negative / expired FX → the quote is **invalid**
  (`INVALID_FX_RATE` / `PAYOUT_FLAT_FX_REQUIRED`). No silent 12¢.
* A caller may override the flat fee only with `allowPayoutFlatOverride === true`;
  any other override is rejected and does not change the fee.

## Legacy live values still present (tracked, not hidden)

These remain in the live modules and are catalogued in `LEGACY_CONFLICTS`:

* live 5% withdrawal commission — `src/lib/settlement.ts` `COMMISSION_BPS = 500n`
* hardcoded email fee exemption — `src/lib/settlement.ts` `ZERO_COMMISSION_EMAILS`
* live 0.50% swap fee — `src/lib/settlement.ts` `DEFAULT_SWAP_FEE_BPS = 50`
* fixed $0.01 network charge — `src/lib/pricing.ts` `FIXED_GAS_USD = 0.01`

They are **not** wired into the isolated selected-policy path and are blocked
from production by the external review gates. See `FINAL_ISSUE_TRACKER.csv`
rows `PRICE-LEGACY-*`.

## Open operator decisions

1. **₹699 Pro price** — `PROVISIONAL`; requires explicit operator confirmation.
2. **UTC vs IST monthly boundary** — the reference uses **UTC**; the final
   billing-period boundary needs operator confirmation. Do not silently change.
