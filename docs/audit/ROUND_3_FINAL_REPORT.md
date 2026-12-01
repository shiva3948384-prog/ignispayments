# Round 3 — Final report

**Isolated development and simulation only. No production financial execution.**

## 1. Objective

Verify the Round 2 baseline against the actual code, fix the remaining critical
defects in an executable reference implementation, persist the financial
invariants on a disposable PostgreSQL database, and prove them with regression
tests — without moving funds, deploying contracts, or touching production.

## 2. Baseline verified (not assumed)

| Item | Value |
|---|---|
| Commit | `9809c8e` on `master` |
| Tracked files | 477 |
| Currency symbols | 360 |
| Asset / network rows | 812 |
| App-declared checkout pairs | 18 |
| Distinct checkout symbols | 15 |
| `SWAP_ENABLED` | `true` (shipped) |
| `AUTO_PAYOUT_ENABLED` | `true` (shipped) |

## 3. What Round 3 built

* `src/lib/audit/persistent/accounts.ts` — 14-account double-entry model.
* `prisma/audit-round3/0001_audit_journal.sql` — immutable, balanced,
  idempotent journal + withdrawal/refund/auto-payout/batch/webhook/provider/
  operator-surplus tables. **Audit-only; not a Prisma migration.**
* `src/lib/webhooks/replayProtection.ts` — timestamp-bound HMAC, freshness,
  constant-time compare, atomic dedupe, redaction.
* `src/lib/audit/safetyGuard.ts` — fail-closed environment guard.
* `src/lib/audit/currencyFixtures.ts` — seven evidence categories, capability
  CSV, no `LIVE_VERIFIED`.
* F-16 — removed the `$0.12` arithmetic fallback; explicit override gate.
* Six hermetic harnesses + one PostgreSQL harness.

## 4. Defects

| ID | Result |
|---|---|
| F-06 duplicate withdrawal | one winner under 2- and 10-way races; uncertainty parked; one payout entry after reconciliation |
| F-07 auto-payout | one allocation per key; 5/10 debits; never negative |
| F-08 operator profit | surplus deducted once; 2/10 forwards; never negative |
| F-09 refunds | one full refund; ceiling enforced; duplicate no-op |
| F-10 accounting | 14 accounts, 45 entries, 88 lines, trial balance + 7/7 reconciliation |
| F-16 `$0.12` fallback | **fixed**; no arithmetic use; override rejected without opt-in |
| F-19 atomic ports | 9 batches / 926 items; rollback on release failure |
| NEW-01 partial enqueue | released once; orphan is a no-op |
| NEW-02 webhook replay | first accepted, replay/stale/future rejected |

All live entry points remain **blocked**.

## 5. Test evidence

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | 20/20 files, 1,196 assertions |
| `npm run test:audit` | 13/13 suites, 680 assertions |
| `npm run postgres-test` | 52 assertions |
| `npm run test:postgres:round3` | **152 assertions** |
| `npm run build` | exit 0 |
| `npm run cf:build` | see `ROUND_3_TEST_EXECUTION.md` |
| Browser E2E | see `ROUND_3_TEST_EXECUTION.md` |
| Redis | **NOT RUN** (no dependency/daemon) |

## 6. Accounting reconciliation

```
available_minor = Σ LIAB_MERCHANT_AVAILABLE (credit − debit)
reserved_minor  = Σ (LIAB_MERCHANT_RESERVED + LIAB_WITHDRAWAL + LIAB_REFUND) (credit − debit)
```

All 7 seeded merchants reconcile; the trial balance balances; no uncertain item
is counted as settled; no principal is debited from revenue.

## 7. Fee policy (unchanged)

Free ₹0/₹0, 0% to ₹5,00,000 then 0.30% on the excess; Pro 0.30% + ₹699
**provisional**; swap 0.30% once; payout ₹10/recipient at quote-time FX; gas and
liquidity variable; GST/TDS/VAT `TAX_POLICY_UNVERIFIED`.

## 8. Live blockers

* Exposed `ghp_...` token must be revoked/rotated.
* XR-01 (accounting), XR-12 (withdrawals/payouts/webhooks), XR-13 (contracts)
  remain `EXTERNAL_REVIEW_REQUIRED`.
* ₹699 price, UTC boundary, legal `noindex` and tax policy are operator/legal
  decisions.
* No production database, provider or contract was used.

## 9. Conclusion

Round 3 converts the Round 2 claims into executable, persisted evidence and
closes the F-16 fallback. It does **not** authorise production execution. Every
live money path remains gated.

> **ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION
> BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR
> APPROVAL.**