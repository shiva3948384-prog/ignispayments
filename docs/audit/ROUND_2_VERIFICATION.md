# Round 2 — Verification of Round 1 Claims

Scope: every material claim Round 1 made is re-checked against the **current**
code in this repository, not against Round 1's own prose. A claim is only
"verified" if the cited file and the cited behaviour are still present and
produce the stated effect.

Method: `grep`/`Select-String` on the source tree plus the hermetic harnesses in
`scripts/audit/` and `scripts/*-test.ts`. No network, no database, no funds.

Branch: `audit/round-2-critical-remediation`, based on merged Round 1 master
`9d9acd87`.

---

## 1. Live financial defects (must remain blocked)

| ID | Round 1 claim | Verified? | Evidence (current code) |
|---|---|---|---|
| LIVE-1 | `COMMISSION_BPS = 500n` (5% withdrawal commission) | ✅ | `src/lib/settlement.ts:25` |
| LIVE-2 | Hardcoded 0% email allowlist | ✅ | `src/lib/settlement.ts:32` — `ZERO_COMMISSION_EMAILS = new Set(["agarwalnaman240@gmail.com"])` |
| LIVE-3 | `DEFAULT_SWAP_FEE_BPS = 50` (0.50%) | ✅ | `src/lib/settlement.ts:41` |
| LIVE-4 | `FIXED_GAS_USD = 0.01` flat gas | ✅ | `src/lib/pricing.ts:97` |
| LIVE-5 | `SWAP_ENABLED = "true"` in the deployed edge config | ✅ | `wrangler.jsonc:26` |
| LIVE-6 | `AUTO_PAYOUT_ENABLED = "true"` in the deployed edge config | ✅ | `wrangler.jsonc:30` |

These are **live** values. They are excluded from the selected policy and are
asserted to be *absent* from the simulator by
`scripts/audit/fee-policy-validation.ts` ("legacy exclusion" block). They remain
a release gate; this audit does not change them.

## 2. Critical findings F-06 … F-10

| ID | Round 1 claim | Verified? | Evidence (current code) |
|---|---|---|---|
| F-06 | `payWithdrawalNow` does read → broadcast → update with no claim | ✅ | `src/lib/payout/index.ts:371` (`payWithdrawalNow`), row write at `:418` |
| F-07 | `runPayoutTick` does `findFirst(pending)` → `create` with no unique index | ✅ | `src/lib/payout/index.ts:184` (`runPayoutTick`), `findFirst` `:238`, `create` `:269`, `update` `:281` |
| F-08 | `forwardOperatorProfit` reads hot-wallet vs liability, then sends surplus unlocked | ✅ | `src/lib/payout/index.ts:448` (`forwardOperatorProfit`) |
| F-09 | `createRefund` checks outstanding then creates with no transaction/lock | ✅ | `src/lib/refunds.ts:65` (`createRefund`), `findMany` `:95`, `available` computed `:105`, `create` `:147` |
| F-10 | Balance is a derived ledger, no double-entry journal | ✅ | Balance helpers in `src/lib/settlement.ts`; no `JournalEntry` model in `prisma/schema.prisma` (XR-01) |

Round 1's line numbers for F-08 (`461-486`) have drifted ~13 lines; the function
is still present and still unlocked. Line drift is noted, not hidden.

## 3. Medium findings F-16, F-18 … F-20

| ID | Round 1 claim | Verified? | Evidence |
|---|---|---|---|
| F-16 | `PAYOUT_FLAT_FEE_USD_CENTS = 12` disagrees with the ₹10 INR policy | ✅ | Round 1: `src/lib/payouts/fees.ts` had a hardcoded 12¢ constant; the audit-side `simulationPolicy.ts` computed `ceil(₹10 @ ₹80) = 13¢`. **Fixed in Round 2** (see `ROUND_2_FEE_POLICY_VALIDATION.md`). |
| F-18 | `worker.ts` header claims "only a heartbeat" but the cron moves money | ✅ | `worker.ts` `scheduled()` invoked consolidation, swap, payout and operator-forward ticks; old header said "lightweight heartbeat". **Corrected in Round 2.** |
| F-19 | Mass-payout atomic ports are optional; omission silently degrades to racy path | ✅ | Round 1 `payouts/types.ts` ports were optional. **Fixed in Round 2** with `SafetyMode`/`strict` default (see `ROUND_2_MASS_PAYOUTS.md`). |
| F-20 | `worker.ts` is `// @ts-nocheck` | ✅ | Round 1 line 14 carried a file-wide exemption; `worker.ts` is **inside** the `tsconfig` `include` glob (`**/*.ts`) and not in `exclude`. **Fixed in Round 2.** |

## 4. Accounting conservation claims

| Round 1 claim | Verified? |
|---|---|
| Every reference-model entry balances (Σ debits = Σ credits) | ✅ re-proved, now with deposit/reservation lifecycle (`ROUND_2_ACCOUNTING_INTEGRITY.md`) |
| Operator revenue = itemised fee lines, exactly once | ✅ |
| Pass-through (gas/liquidity) is never booked as revenue | ✅ |
| The **live** system does not satisfy these because it has no journal | ✅ (unchanged; F-10/XR-01 still open) |

## 5. Currency fixture claim

| Round 1 claim | Verified? |
|---|---|
| Fixture had only **65** distinct symbols | ✅ confirmed as the Round 1 baseline defect |
| Round 1 asserted "65 symbols" as its fixture coverage | ✅ |

Round 2 raises this to **360 distinct symbols / 812 (symbol, network) rows** —
see `ROUND_2_CURRENCY_MATRIX.md`. No claim is made that 350+ are live.

## 6. Environment / reproducibility claims

| Claim | Verified? |
|---|---|
| `npm test` is hermetic (no network/DB/funds) | ✅ 20 files, 1,196 assertions, all offline |
| Typecheck excludes `scripts/` | ✅ `tsconfig.json` `exclude: ["scripts", ...]` |
| Postgres/Redis integration needs a live DB | ✅ no `psql`/`redis-cli`, ports 5432/6379 closed → those suites **NOT RUN** |
| Browser E2E needs Playwright | ✅ Playwright/axe are **not installed** → E2E **NOT RUN** |

## 7. Verdict

Every material Round 1 defect claim is **confirmed** against current code. The
Round 1 remediation artefacts (reference accounting model, fee simulator,
ChangeNOW simulation, race harnesses) all still exist and still pass. Round 2's
job is to (a) reproduce the money-moving defects, (b) fix what can be fixed in
isolation, and (c) add regression coverage — not to re-litigate Round 1.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
