# Round 2 — Defect Reproduction and Remediation

Each defect is (1) reproduced deterministically in an isolated harness, (2) fixed
where the fix touches only proposed/isolated code, or left as a documented
release gate where the fix would touch live money. **No live money path is
modified. No live execution is enabled.**

Harnesses are offline: no network (except `127.0.0.1` loopback in
`mass-payouts-http`), no database, no provider key, no funds. Run with:

```
npm run test:audit
```

---

## F-06 — `payWithdrawalNow` read → broadcast → update (critical)

**Reproduced:** `scripts/audit/auto-withdrawal-race.ts`.

The harness replays the exact sequence against an in-memory row + fake
broadcaster. Result: with the current sequence, **two concurrent requests both
broadcast** (2 calls), and a DB failure *after* broadcast leaves the row
`pending`, so the next tick re-broadcasts. The claim-first reference shows
exactly **one** broadcast and one `paid`.

```
── current: two concurrent withdrawals ──
  ✓ current: both broadcast (double-pay)
── fix: claim-first ──
  ✓ fixed: exactly one broadcast
  ✓ fixed: exactly one paid
```

**Fix status:** reference model + regression test added. The **live** function
`src/lib/payout/index.ts:371` is **not** changed — it needs the same
claim-first + idempotent reconciliation shipped and independently reviewed. Gate
unchanged.

## F-07 — `runPayoutTick` check-then-create (critical)

**Reproduced:** `scripts/audit/auto-withdrawal-race.ts` — multi-merchant tick.

N concurrent ticks for the same merchant produce exactly one payout under the
claim-first model; the current `findFirst → create` has no unique constraint, so
two ticks can create two payouts. A **unique partial index** on
`Withdrawal(merchantId)` for `status in (pending, processing)` is the required
live fix (`ROUND_2_DATABASE_INTEGRITY.md`).

## F-08 — `forwardOperatorProfit` unlocked surplus (critical)

**Reproduced:** documented in `auto-withdrawal-race.ts` and modelled in the
accounting lifecycle (`postReserve`/`postRelease`). Two concurrent forwards read
the same hot-wallet-vs-liability surplus and both send it, pushing merchant
float below liability. The reservation model proves the invariant that must hold
(`spendable + reserved = merchant payable`).

**Fix status:** live `forwardOperatorProfit` unchanged; requires a lock shared
with the payout path. Gate unchanged.

## F-09 — `createRefund` check-then-create (high)

**Reproduced:** `scripts/audit/refund-race.ts` (19 assertions).

```
── F-09: two concurrent full refunds ──
  ✓ current: both requests report success
  ✓ current: two Refund rows created
  ✓ current: refunded total is 200% of the payment
  ✓ current: over-refund confirmed (reserved > remaining)
── fix: two concurrent full refunds ──
  ✓ fixed: exactly one request succeeds
  ✓ fixed: the loser reports REFUND_EXCEEDS_AVAILABLE
```

The harness mirrors `src/lib/refunds.ts` (`remaining → outstanding → available →
create` at `:89`–`:147`) and shows the minimal fix: run the read + insert in one
serialised critical section (Postgres `SELECT … FOR UPDATE` on the payment row,
or a conditional insert guarded by a balance row). Partial-over-refund, idempotent
replay, and sequential lifecycle are all asserted.

**Fix status:** reference model + regression test added; live `refunds.ts`
unchanged (touches live money). Gate unchanged.

## F-10 — no double-entry journal (high, XR-01)

**Reproduced / extended:** `scripts/audit/accounting-integrity.ts` and
`src/lib/audit/accounting.ts` (see `ROUND_2_ACCOUNTING_INTEGRITY.md`). The
reference model now covers pending→confirmed deposits and the payout reservation
lifecycle, and re-proves Σ balances = 0 and every entry balanced. The **live**
system is still derived, not a journal. Gate unchanged.

## F-16 — two flat-fee definitions (medium) — **FIXED**

**Reproduced then fixed.** Round 1: `src/lib/payouts/fees.ts` charged a hardcoded
`12¢` per recipient while the policy is **₹10 INR**. At ₹80/USD, `ceil(₹10)` =
**13¢**, so the mass-payout estimate was 1¢/recipient cheap.

**Fix:** ₹10 is now the single source of truth, converted at **quote-time FX,
rounded up**. Applied in `src/lib/payouts/fees.ts` (`fxMicro` dependency;
`flatFeeInrPaise` and `fxMicro` surfaced on `PayoutEstimate`) and
`src/lib/fee/feeEngine.ts` (payout branch; `PAYOUT_FLAT_FEE_USD_CENTS` demoted to
a legacy fallback). Regression coverage in `scripts/fee-engine-test.ts` incl.
FX-sensitivity (₹90→12¢, ₹80→13¢) and `scripts/payouts-test.ts`.

## F-18 — misleading worker header (high) — **FIXED**

`worker.ts` claimed the `scheduled` handler was "only a lightweight heartbeat".
In fact it runs the webhook retry, consolidation/sweep, swap, auto-payout and
operator-forward ticks. The **doc/comment is corrected**; no execution change.
The header now states plainly what the cron moves and that LIVE FINANCIAL
EXECUTION IS BLOCKED.

## F-19 — optional atomic ports (medium) — **FIXED**

Mass-payout safety ports were optional, so a store that omitted `claimItem`/
`reserve` silently degraded to the racy path. Round 2 introduces
`SafetyMode = "strict" | "best_effort"` with `DEFAULT_SAFETY_MODE = "strict"`:
missing atomic ports now **throw before any money moves**
(`SafetyError`). `best_effort` is an explicit, test-only opt-out. Regression
coverage in `scripts/audit/mass-payouts-http.ts` and `scripts/payouts-test.ts`.

## F-20 — `worker.ts` `@ts-nocheck` (medium) — **FIXED**

The file-wide `// @ts-nocheck` is removed. `worker.ts` is inside the `tsconfig`
`include` glob, so it is now type-checked. Local, narrow types
(`WorkerEnv`, `WorkerContext`, `ScheduledEvent`, `errorMessage`) describe only
what the entry point touches. `npm run typecheck` passes with **0 errors**.

---

## Reproduction matrix

| ID | Severity | Harness | Reproduced | Fixed (isolated) | Live gate |
|---|---|---|---|---|---|
| F-06 | Critical | auto-withdrawal-race | ✅ | model + test | still blocked |
| F-07 | Critical | auto-withdrawal-race | ✅ | model + test + schema proposal | still blocked |
| F-08 | Critical | auto-withdrawal-race + accounting | ✅ | model | still blocked |
| F-09 | High | refund-race | ✅ | model + test | still blocked |
| F-10 | High | accounting-integrity | ✅ | reference model extended | still blocked |
| F-16 | Medium | fee-engine-test, fee-policy-validation | ✅ | **code fixed** | n/a (fee) |
| F-18 | High | worker.ts review | ✅ | **comment fixed** | still blocked |
| F-19 | Medium | mass-payouts-http, payouts-test | ✅ | **code fixed (strict default)** | still blocked |
| F-20 | Medium | typecheck | ✅ | **code fixed** | n/a |

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
