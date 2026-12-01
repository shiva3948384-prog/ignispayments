# Round 3 — Verification of the Round 2 baseline

**Verified against code and executable harnesses, not against Round 2 prose.**
Baseline commit: `9809c8e` (`master`). Repository working tree: synthetic only.

## 1. What was re-derived from the repository

| Claim | Round 2 value | Round 3 re-derivation | Evidence |
|---|---|---|---|
| Tracked files | — | **477** | `git ls-files` |
| Distinct currency symbols | 360 | **360** | `scripts/audit/currency-capability-r3.ts` |
| Asset / network rows | 812 | **812** | same |
| App-declared checkout pairs | 18 | **18** | same |
| Distinct symbols in the checkout registry | 15 | **15** | same |
| `SWAP_ENABLED` in shipped config | `true` | **`true`** | `wrangler.jsonc` |
| `AUTO_PAYOUT_ENABLED` in shipped config | `true` | **`true`** | `wrangler.jsonc` |

The currency matrix is re-generated into
`docs/audit/ROUND_3_CURRENCY_CAPABILITIES.csv` (812 rows) with a seven-category
evidence model. No row is labelled `LIVE_VERIFIED` and every row carries
`advertised_as_live=false`.

## 2. Selected fee policy (unchanged)

| Item | Value | Source of truth |
|---|---|---|
| Free plan | ₹0 / ₹0 | `src/lib/fee/feeEngine.ts` |
| Free pay-in | 0% up to ₹5,00,000, then **0.30%** on the excess | `FREE_MONTHLY_CAP_INR_PAISE = 50_000_000`, `GATEWAY_BPS = 30` |
| Pro pay-in | **0.30%** | `GATEWAY_BPS = 30` |
| Pro monthly | **₹699 — PROVISIONAL** | `PRO_MONTHLY_FEE_INR_PAISE = 69_900`, `PRO_MONTHLY_FEE_PROVISIONAL = true` |
| Swap partner | **0.30%**, charged once | `SWAP_PARTNER_BPS = 30` |
| Payout flat | **₹10 / recipient at quote-time FX** | `PAYOUT_FLAT_FEE_INR_PAISE = 1_000` |
| Gas / liquidity | variable, itemised, never hidden in a spread | `payouts/fees.ts` |
| GST / TDS / VAT | `TAX_POLICY_UNVERIFIED` | `src/lib/audit/simulationPolicy.ts` |

The ₹10 fee converts at the quote-time rate and rounds **up**. At ₹80/USD it is
13¢; at ₹90/USD it is 12¢. The INR amount is invariant.

## 3. F-16 — the `$0.12` fallback is gone

* `PAYOUT_FLAT_FEE_USD_CENTS = 12n` still exists **only** as a deprecated
  declaration. A source scan proves there is no arithmetic use of it
  (`pricing-consistency.ts`, “legacy 12¢ constant appears only in its
  deprecated declaration”).
* Missing, zero or negative FX rate now marks the quote invalid
  (`INVALID_FX_RATE` / `PAYOUT_FLAT_FX_REQUIRED`). There is no silent 12¢
  fallback.
* A caller may override the flat fee **only** with
  `allowPayoutFlatOverride === true`. Any other override is rejected and does
  not change the fee.

## 4. Executable verification re-run in Round 3

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | **20 / 20 files**, **1,196 assertions** |
| `npm run test:audit` | **13 / 13 suites**, **680 assertions** (449 Round 2 + 231 Round 3) |
| `npm run postgres-test` | **52 assertions**, 0 failed |
| `npm run test:postgres:round3` | **152 assertions**, 0 failed |
| `npm run build` | see `ROUND_3_TEST_EXECUTION.md` |
| `npm run cf:build` | see `ROUND_3_TEST_EXECUTION.md` |

## 5. What is *not* verified

* No live provider, chain, ChangeNOW, payout or withdrawal path was executed.
* No production database, credential or contract was touched.
* Redis and browser E2E are reported as **NOT RUN** with exact blockers in
  `ROUND_3_TEST_EXECUTION.md`.