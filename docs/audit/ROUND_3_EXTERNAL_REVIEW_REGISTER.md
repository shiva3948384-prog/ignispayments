# Round 3 — External review register (view of XR-01…XR-13)

Round 3 does not resolve any external gate. It strengthens the *internal*
evidence behind them. IDs match `docs/audit/EXTERNAL_REVIEW_REGISTER.md`.

| Gate | Scope touched by Round 3 | Round 3 evidence | Status |
|---|---|---|---|
| **XR-01** | Accounting integrity / double-entry | 14-account persisted journal, immutability, deferred balance, trial balance, 7/7 reconciliation | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-02** | Custody & segregation | Reconciliation proves merchant liabilities separately from operator revenue, but custody is unchanged | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-03** | Key management | Not touched; no live keys used | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-04** | Reconciliation & settlement proof | Synthetic reconciliation only; no real data | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-05** | Legal classification | Legal `noindex` decision still open | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-08** | Pen test | No black-box test executed | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-09** | On-chain settlement | No live chain interaction | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-12** | Payments / mass payouts / webhooks / payout signing | F-06/F-07/F-08/F-09/F-19/NEW-01/NEW-02 modelled and regression-tested; **not wired, not deployed** | `EXTERNAL_REVIEW_REQUIRED` |
| **XR-13** | Smart contracts / cross-chain swap | Contracts untouched and undeployed | `EXTERNAL_REVIEW_REQUIRED` |

## Proposed new gate (not yet numbered in the canonical register)

| Proposed | Scope | Why it needs a specialist |
|---|---|---|
| Tax policy | GST / TDS / VAT | Round 3 keeps `TAX_POLICY_UNVERIFIED`; only a tax professional can set withholding and invoicing rules |

## What “reviewed” would require

1. A named independent reviewer for each gate.
2. Read-only access to the persistent model and the evidence logs.
3. Explicit sign-off that the live entry point may be enabled, with the
   corresponding flag and a rollback plan.

Until then the mandatory status line stands:

> **ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION
> BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR
> APPROVAL.**