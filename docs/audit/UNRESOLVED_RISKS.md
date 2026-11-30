# Unresolved Risks

Open risks at the end of this audit. **None are closed by internal testing.** Severity is for a production launch; the current deployment is inert (no live financial activation).

---

## 1. Critical — must be fixed before any live payout

| ID | Risk | Location | Why it is open | Owner |
|---|---|---|---|---|
| F-06 | Concurrent `payWithdrawalNow` double-broadcasts; DB failure after broadcast leaves the row re-payable | `src/lib/payout/index.ts:384-421` | Needs claim-first + idempotent reconciliation; touches live money | Eng + finance |
| F-07 | `runPayoutTick` check-then-create can create two payouts for one balance | `src/lib/payout/index.ts:238-277` | Needs unique partial index + claim | Eng + DBA |
| F-08 | `forwardOperatorProfit` can forward the same surplus twice, sending merchant float | `src/lib/payout/index.ts:461-486` | Needs a lock shared with payouts | Eng + finance |

## 2. High

| ID | Risk | Location | Owner |
|---|---|---|---|
| F-01 | Live 5% withdrawal commission vs selected 0% | `src/lib/settlement.ts:25` | Finance/operator |
| F-02 | Live 0.50% swap fee vs selected 0.30% | `src/lib/settlement.ts:41` | Finance/operator |
| F-03 | Live fixed $0.01 gas vs live/estimated gas | `src/lib/pricing.ts:97,431` | Eng |
| F-04 | Hardcoded email commission exemption | `src/lib/settlement.ts:32` | Finance/operator |
| F-05 | Duplicate/stacked commission if legacy + proposed coexist | `settlement.ts` + `feeEngine.ts` | Finance |
| F-09 | `createRefund` check-then-create over-reservation race | `src/lib/refunds.ts:95-155` | Eng |
| F-10 | Derived ledger, no double-entry journal (XR-01) | `src/lib/settlement.ts` | Finance + external accountant |
| F-18 | Edge cron header claims "heartbeat" but moves money (consolidate/swap/payout/forward) | `worker.ts:8-12, 288-370` | Eng |
| F-15 | "350+ currencies" must not be claimed from fixtures | `src/lib/audit/currencyFixtures.ts` | Marketing/legal |

## 3. Medium

| ID | Risk | Location | Owner |
|---|---|---|---|
| F-11 | (fixed in proposal) 32-bit fingerprint collision → wrong-batch replay | `payouts.service.ts` | Eng |
| F-12 | (fixed in proposal) zero-gas/zero-liquidity under-quote | `payouts/fees.ts:206-235` | Eng |
| F-13 | (fixed in proposal) worker could re-claim in-flight item | `payout.worker.ts` | Eng |
| F-14 | (fixed in proposal) partial enqueue left half-live batch | `payouts.service.ts` | Eng |
| F-16 | Two flat-fee definitions: 12¢ constant vs ₹10 FX (13¢ at ₹80) | `payouts/fees.ts:252` vs `simulationPolicy.ts` | Eng/finance |
| F-17 | Live quote math is float USD, not integer minor units | `src/lib/pricing.ts` | Eng |
| F-19 | Mass-payout atomic ports are **optional**; omission silently degrades to racy path | `payouts/types.ts` | Eng |
| F-20 | `worker.ts` is `@ts-nocheck` | `worker.ts:14` | Eng |

## 4. External review gates (unchanged, cannot be self-certified)

| ID | Gate | Status |
|---|---|---|
| XR-01 | Double-entry / accounting integrity | `EXTERNAL_REVIEW_REQUIRED` |
| XR-02 | Custody & fund segregation | `EXTERNAL_REVIEW_REQUIRED` |
| XR-03 | KMS/HSM key management, hot/cold split | `EXTERNAL_REVIEW_REQUIRED` |
| XR-04 | Reconciliation & settlement proof | `EXTERNAL_REVIEW_REQUIRED` |
| XR-05 | Legal classification (processor / MSB / VASP) | `EXTERNAL_REVIEW_REQUIRED` |
| XR-06 | Privacy (GDPR / DPDP) | `EXTERNAL_REVIEW_REQUIRED` |
| XR-07 | AML / KYC | `EXTERNAL_REVIEW_REQUIRED` |
| XR-08 | Penetration test | `EXTERNAL_REVIEW_REQUIRED` |
| XR-09 | On-chain settlement review | `EXTERNAL_REVIEW_REQUIRED` |
| XR-10 | Accessibility (WCAG 2.2 AA) | `EXTERNAL_REVIEW_REQUIRED` |
| XR-11 | Custom auth/session stack | `EXTERNAL_REVIEW_REQUIRED` |
| XR-12 | Transparent payments, mass payouts, HMAC webhooks, payout signing/nonce | `EXTERNAL_REVIEW_REQUIRED` |
| XR-13 | Smart contracts + cross-chain swap routing | `EXTERNAL_REVIEW_REQUIRED` |

**Contracts remain UNAUDITED.** Never describe `contracts/proposed` as audited. The Hardhat suite (18 passing) is a local test, not an audit.

## 5. Operator actions (not code)

| # | Action | Why | Status |
|---|---|---|---|
| O-1 | **Rotate/revoke the exposed `ghp_…` GitHub token** | Observed in the prior session; not committed, but must be treated as compromised | **OPEN** |
| O-2 | Provide `SENTRY_AUTH_TOKEN` (+ `SENTRY_ORG`, `SENTRY_PROJECT`, `ERROR_TRACKING_RELEASE`) for source-map upload | Sentry source maps cannot be validated without it | **BLOCKED** |
| O-3 | Confirm the legal-pages **index vs `noindex`** decision | Pages currently `noindex`; SEO/legal decision outstanding | **OPEN** |
| O-4 | Confirm the **₹699 Pro** price | Provisional in the selected policy | **OPEN** |
| O-5 | Confirm tax treatment (GST / TDS / VAT) | Unverified; tax counsel required | **OPEN** |
| O-6 | Decide whether the selected policy **replaces** or **coexists with** live pricing | Determines the migration and the double-charge fix | **OPEN** |
| O-7 | Apply the additive `manual-*.sql` migrations in the correct order before deploying dependent code | Deploy-order hazard (see `DATABASE_INTEGRITY_REPORT.md`) | **OPERATOR STEP** |
| O-8 | Provide an isolated Postgres + Redis for integration tests | Enables the `NOT RUN` suites | **BLOCKED** |

## 6. Suites not run (environmental)

Browser E2E, live Postgres integration, live rate-limit Postgres E2E, DB-backed webhook test, live watcher test, real provider calls, real signer/broadcast, Sentry upload. See `TEST_EXECUTION_REPORT.md §5`.

## 7. Release condition

A production financial release requires **all** of:

1. F-06/F-07/F-08/F-09 fixed and independently reviewed.
2. A single, approved fee policy (no legacy/proposed coexistence, F-01…F-05, F-16 resolved).
3. A double-entry journal or an externally accepted equivalent (XR-01).
4. XR-12 and XR-13 `EXTERNAL_REVIEW_COMPLETE` with artefacts.
5. Contract audit complete (not just local tests).
6. A funded testnet rehearsal with reconciliation.
7. Authorized operator approval recorded.

Until then:

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**