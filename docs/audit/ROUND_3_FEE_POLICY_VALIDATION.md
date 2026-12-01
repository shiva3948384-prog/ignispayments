# Round 3 — Fee policy validation

The selected policy is unchanged from Round 2. Round 3 re-derives it and proves
F-16 (the ₹10 payout fee has no `$0.12` fallback).

## Policy

| Item | Value |
|---|---|
| Free plan | ₹0 / ₹0 |
| Free pay-in | 0% up to ₹5,00,000, then **0.30%** on the excess |
| Pro pay-in | **0.30%** |
| Pro monthly | **₹699 — PROVISIONAL** (operator must confirm) |
| Swap partner | **0.30%**, once per swap |
| Payout flat | **₹10 / recipient at quote-time FX**, rounded up |
| Gas | variable, estimated at quote time, itemised |
| Liquidity | variable third-party cost, itemised, never hidden in a spread |
| GST / TDS / VAT | `TAX_POLICY_UNVERIFIED` |

## Boundary checks (`pricing-consistency.ts`, 56 assertions)

* ₹5,00,000 cap: an invoice that lands exactly on the cap is free; 0.30% applies
  only to the excess, rounded up to the paise.
* Pro: 0.30% on the whole amount.
* Swap: 0.30% partner fee, no gateway fee on top (no double charge).
* Withdrawal: 0 bps commission, net equals gross.
* Payout flat:
  * ₹10 at ₹80/USD → 13¢
  * ₹10 at ₹83/USD → 13¢
  * ₹10 at ₹90/USD → 12¢
  * ₹10 at ₹100/USD → 10¢
  * the INR amount is invariant across recipient counts (1, 3, 10, 100, 500).
* Zero and negative FX are rejected.

## F-16 — no `$0.12` fallback

* Missing FX → the quote is invalid, and the payout fee is marked unpriceable.
* No silent 12¢ per-recipient fallback occurs.
* Negative FX → invalid.
* Unauthorised override rejected; the fee is unchanged.
* Authorised override (`allowPayoutFlatOverride: true`) is applied.
* Source scan: `PAYOUT_FLAT_FEE_USD_CENTS = 12n` appears only in its deprecated
  declaration, with **no arithmetic use**.
* `src/lib/payouts/fees.ts` re-exports the canonical
  `PAYOUT_FLAT_FEE_INR_PAISE` and uses it for the estimate; the only 12¢ text in
  that file is in a comment, not code.

## Legacy live values are still present (not silently claimed as fixed)

`pricing-consistency.ts` asserts the live legacy values still exist in the live
modules so they are tracked, not hidden:

* live 5% withdrawal commission (`COMMISSION_BPS = 500n`, `settlement.ts`)
* live email allowlist exemption (`ZERO_COMMISSION_EMAILS`)
* live 0.50% swap fee (`DEFAULT_SWAP_FEE_BPS = 50`)
* live fixed $0.01 gas (`FIXED_GAS_USD = 0.01`)

Five legacy conflicts are catalogued with a named source in
`LEGACY_CONFLICTS`.

## Open operator decisions

* **₹699 Pro price** — marked `PROVISIONAL`; not activated.
* **UTC monthly-period boundary** — still needs operator confirmation.

## Evidence

`docs/audit/evidence/round3/test-audit.log` (suite
`pricing-consistency.ts`: 56 passed).