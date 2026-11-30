# Fee Engine Validation

Two independent suites prove the selected policy in `SELECTED_FEE_POLICY.md`:

| Suite | Command | Result | Time |
|---|---|---|---|
| Policy proof (holistic, includes simulation module) | `npx tsx scripts/audit/fee-policy-validation.ts` | **64 passed, 0 failed** (exit 0) | 0.2 s |
| Engine regression (the shipped proposed engine) | `npx tsx scripts/fee-engine-test.ts` | **80 passed, 0 failed** (exit 0) | 0.2 s |

Both are hermetic: fake gas oracle, fake volume reader, fake swap provider, fixed `now`. No network, no DB, no funds.

Reference FX in the proof: **1 USD = 80 INR** (`FX80 = 80_000_000n` micro) unless stated.

---

## 1. Policy proof — 64 assertions, grouped

### Boundary (16) — `fee-policy-validation.ts:64-112`

| Assertion | Expected |
|---|---|
| Below cap, invoice ₹4,99,999.20 → chargeable | ₹0 |
| Below cap → gateway fee | 0 |
| **Equal** cap, invoice exactly ₹5,00,000 → chargeable | ₹0 |
| Equal cap → gateway fee (boundary **inclusive**) | 0 |
| Equal cap → allowance **before** invoice | `50000000` |
| Equal cap → allowance **after** invoice | `0` |
| Above by 1 cent → chargeable | ₹0.80 (80 paise) |
| Above by 1 cent → 0.30% rounds **up** | 1 paise |
| Above cap ($7,000) → chargeable | ₹60,000 |
| Above cap → 0.30% of ₹60,000 | ₹180 → 225 cents |
| Above cap → net = gross − gateway | 699,775 cents |
| Volume already at cap, ₹8,000 invoice → all chargeable | ₹8,00,000 |
| Volume already at cap → gateway | ₹24 → 30 cents |
| 1 paise allowance left → free part | 1 paise |
| 1 paise allowance left → gateway rounds up | 1 cent |
| PRO → 0.30% on the whole amount | 30 cents |

### Monthly reset (4) — `:114-130`

Month key Nov / Dec; November reads the November row (`12_345n`); December starts at `0n`.

### Concurrency (4) — `:132-197`

A serialised volume store: final volume equals the sequential sum; **no fee lost or duplicated**; 1 of 20 invoices is free and 19 are charged; total gateway is ₹450 → 563 cents (ceil per invoice).

### Rounding (6) — `:199-206`

`applyBps(1¢, 0.30%) = 1`; `applyBps(333¢) = 1`; `applyBps(10_000¢) = 30`; `ceilDiv(7,3)=3`; simulation `applyBpsUp` matches the engine; INR→USD rounds up (₹12.04 → 13¢); USD→INR floors (1¢ = ₹0.83).

### Quote expiry (1) — `:208-226`

A quote at `12:00:00Z` with 60 s TTL expires at `12:01:00.000Z`.

### Fee separation (6) — `:228-270`

For a swap: gas line `7`, liquidity `25`, swap-partner `30`, **gateway `0`**, total `62`, and `sum(lineItems) === total`.

### Single swap fee (5) — `:272-338`

| Case | Gateway | Partner | Total |
|---|---|---|---|
| PRO swap | **0** | 30 | **30, not 60** |
| FREE swap above cap | **0** | 3000 | **3000, not 6000** |
| Simulation swap | 0 | 30 | — |

(Plus the engine-level "PRO swap: partner is 30 (one 0.30%)".)

### ₹10 → USD FX drift (10) — `:340-363`

`payoutFlatUsdCents`: ₹80→**13¢**, ₹83→**13¢**, ₹90→**12¢**, ₹100→**10¢** (ceil); flat stays `1000` paise. Payout FX group: ₹30 flat = `3000` paise; USD flat drifts with FX; total debit includes gas (`10_000 + 39 + 15`).

### Legacy exclusion (3) — `:365-370`

With the selected policy, withdrawal commission = **0 bps**, fee = **0**, net = gross (`10_000`).

### Integer-only (1) — `:380-382`

`2^53 + 1` is preserved through `applyBpsUp` (no `Number` cast), proving `bigint`-safe arithmetic.

---

## 2. Engine regression — 80 assertions

`scripts/fee-engine-test.ts` exercises the shipped proposed engine end-to-end. Groups (all passing):

- `ceilDiv` / `applyBps` including sub-cent rounding.
- USD↔INR conversions (ceil on the charge side).
- Cap constant is ₹5,00,000.
- **Free within cap:** valid, gateway 0, gas itemised, total = gas, net = gross − gas, remaining allowance, line items sum.
- **Cap crossed:** remaining allowance ₹5, only the excess chargeable, 0.30% on the excess only, still valid, line items sum.
- **Pro:** flat 0.30%, total = gateway + gas, net correct.
- **Swap:** liquidity its own line, 0.30% partner, provider gas overrides the oracle, gateway **0** within the cap, total `25 + 30 + 7`, net, direction `CREDIT`, provider source, quote id, line items sum.
- **Payout:** flat × 3, gas × 3, **no gateway**, total `36 + 12`, direction `DEBIT`, recipients get gross, merchant debit = gross + fees, line items sum.
- **Dust:** flagged invalid, minimum not applied, gas safety floor = 3× gas, warning, reason.
- **At minimum:** valid and applied.
- Swap without `toAsset` invalid; swap without provider reports error; zero gross rejected; invalid FX rejected.
- **Providers:** 1inch / Jupiter / ChangeNOW quote parsing, impact bps, endpoint paths, base-unit amounts, Solana gas priced live.
- **Routing:** same asset → direct; no target → direct; same-chain EVM → same-chain DEX; Solana → DEX; different chains → cross-chain; payout short-circuits.
- **Router** dispatches in order.
- **Gas oracle** rounds up; unknown chain → zero.
- **Volume reader** parses the row; missing row = 0; helper value/units.

---

## 3. Findings surfaced by this validation

| ID | Finding | Severity |
|---|---|---|
| F-16 | **Two flat-fee definitions disagree.** `src/lib/payouts/fees.ts:252` charges a hardcoded `PAYOUT_FLAT_FEE_USD_CENTS = 12` per recipient, while `src/lib/audit/simulationPolicy.ts` computes `ceil(₹10 at FX)` = **13¢** at ₹80/USD. At ₹80 the mass-payouts estimate is therefore **1¢/recipient cheaper** than the INR-defined policy. They must be unified (one source of truth, FX-converted) before activation. | Medium |
| R-01 | Swap double-charge (0.60%) was present and is fixed in the isolated engine. | — |
| R-02 | Quote could outlive provider `validUntil`; fixed. | — |

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**