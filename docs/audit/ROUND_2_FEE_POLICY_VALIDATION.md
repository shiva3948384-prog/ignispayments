# Round 2 — Fee Policy Validation

Harness: `scripts/audit/fee-policy-validation.ts` — **81 passed, 0 failed**,
offline (`npm run test:audit`). Engine under test: `src/lib/fee/feeEngine.ts` +
`src/lib/audit/simulationPolicy.ts`. All money is integer minor units (`bigint`
INR paise / USD cents); no `float` participates.

The policy itself is defined in `docs/audit/SELECTED_FEE_POLICY.md`. This
document records Round 2's **boundary, concurrency, timezone and rounding**
evidence, plus the F-16 correction.

---

## 1. Fee model (restated, unchanged from Round 1 selection)

| Flow | Charge |
|---|---|
| Pay-in — Free plan | 0% while cumulative monthly volume ≤ ₹5,00,000; **0.30% on the excess only** above |
| Pay-in — Pro plan | 0.30% on all volume **+ ₹699/mo** (PROVISIONAL) |
| Swap / exchange | **0.30%, exactly once** (swap-partner line); gateway is 0 on a swap |
| Payout — flat | **₹10 per recipient** (INR-denominated; see §5) |
| Payout — gas | live/estimated, itemised (never a fixed $0.01) |
| Payout — third-party liquidity | only if a swap actually occurs |
| Withdrawal | **0%** gateway commission (live 5% is legacy) |
| Refund | principal only |

## 2. Exact rupee boundaries (₹)

New in Round 2: the boundary is exercised in **exact rupees** at
₹100/USD (1 rupee == 1 cent, so whole-cent inputs, no input rounding).

| Invoice ₹ | Chargeable paise | Gateway cents |
|---|---|---|
| ₹0 | 0 | 0 |
| ₹1,00,000 | 0 | 0 |
| ₹4,99,999 | 0 | 0 |
| **₹5,00,000** | **0** | **0** — cap inclusive |
| ₹5,00,001 | 100 (₹1) | 1 |
| ₹6,00,000 | 1,00,00,000 → ₹10,000 excess | 300 |
| ₹10,00,000 | ₹5,00,000 excess → 0.30% = ₹1,500 | 1500 |

Rounding is **always up** (`ceilDiv` / `applyBpsUp`), so the gateway never
under-charges. The dollar-denominated boundary block from Round 1
($6,249.99 / $6,250.00 / $6,250.01 …) still passes.

## 3. Monthly reset + timezone

- The period key is **UTC** (`monthPeriod` → `YYYY-MM`).
- `2026-11-30T18:30Z` (already Dec 1 in IST) maps to period **`2026-11`** — the
  reset does not follow IST. This is explicit and asserted.
- `2026-12-01T00:00:00Z` starts **`2026-12`**.
- A November row does not leak into December; December starts at zero.

**Documented consequence:** an Indian merchant's monthly cap resets at
**05:30 IST on the 1st**, not midnight IST. If the operator wants IST period
boundaries this must be changed deliberately; today the code is UTC.

## 4. Concurrency

Twenty interleaved pay-ins are driven through the engine and compared with the
sequential result: final volume matches, no fee is lost or duplicated,
exactly **1 free + 19 charged**, total gateway **₹450 → 563 cents**. The
free-allowance consumption is order-independent.

## 5. F-16 — ₹10 is the source of truth (fixed)

Round 1 charged a hardcoded **12¢/recipient** while the policy is **₹10 INR**.
Round 2 makes **₹10 the single source of truth**, converted at **quote-time FX,
rounded up**:

| FX (₹/USD) | `₹10 → cents` |
|---|---|
| ₹80 | **13¢** |
| ₹83 | 13¢ |
| ₹90 | 12¢ |
| ₹100 | 10¢ |

The old `$0.12` constant is **not** the source of truth. Applied in
`src/lib/payouts/fees.ts` (`fxMicro` dependency; `flatFeeInrPaise`, `fxMicro`
returned on `PayoutEstimate`) and in `src/lib/fee/feeEngine.ts` (payout branch).
`PAYOUT_FLAT_FEE_USD_CENTS` is retained only as a legacy fallback. Regression
cases live in `scripts/fee-engine-test.ts` (incl. ₹90→12¢ sensitivity) and
`scripts/payouts-test.ts`.

> The Round 1 `SELECTED_FEE_POLICY.md` table shows "$0.12 at the reference FX".
> That was the **approximation**, not the rule. The rule is ₹10 INR, FX-converted
> with round-up; at ₹80/USD that is 13¢.

## 6. Fee separation and the 0.60% trap

A swap is charged the 0.30% **swap-partner** fee and **not** the gateway 0.30%
as well. The separation block proves: gas, liquidity and swap-partner are
distinct lines; the gateway line is **zero on a swap**; line items sum to the
total. For PRO the variable total is 30¢, not 60¢; for FREE above the cap it is
3,000 units, not 6,000.

## 7. Legacy exclusion

The simulator contains **none** of the live values, asserted by name:
withdrawal commission is 0 bps, withdrawal fee is 0, withdrawal net == gross,
and there is no email-exemption constant. The 5% / 0.5% / $0.01 / email
allowlist are recorded as legacy and are catalogued in
`src/lib/audit/simulationPolicy.ts` (`LEGACY_CONFLICTS`), asserted by the harness.

## 8. Quote expiry and integer-only

Quote expiry is carried through and honoured. The "integer-only" block confirms
no `Number` cast contaminates a monetary result.

---

## Result

`fee-policy-validation.ts`: **81 passed, 0 failed.** No live fee behaviour was
changed; only the **isolated/proposed** engine and the audit fixtures were
touched.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
