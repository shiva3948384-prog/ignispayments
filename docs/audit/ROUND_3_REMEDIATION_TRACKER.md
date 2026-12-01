# Round 3 — Remediation tracker

Status vocabulary: **FIXED (code)** / **REFERENCE MODEL** / **GUARDED** /
**LIVE-BLOCKED** / **NOT RUN**.

| ID | Round 2 state | Round 3 change | Status | Live gate |
|---|---|---|---|---|
| F-06 | reproduced, live unchanged | persistent claim/lease/uncertainty model + 2/10-way races | REFERENCE MODEL · LIVE-BLOCKED | XR-12 |
| F-07 | reproduced, live unchanged | persistent auto-payout idempotency + 10-way debit race | REFERENCE MODEL · LIVE-BLOCKED | XR-12 |
| F-08 | reproduced, live unchanged | atomic operator-surplus compare-and-set + 2/10-way races | REFERENCE MODEL · LIVE-BLOCKED | XR-12 |
| F-09 | reproduced, model + test | persistent refund ceiling + concurrency tests | REFERENCE MODEL · LIVE-BLOCKED | XR-12 |
| F-10 | reference model | persisted double-entry journal + immutability + reconciliation | REFERENCE MODEL (not a migration) | XR-01 |
| F-16 | **fixed** | removed `$0.12` fallback; override gate; source scan | **FIXED (code)** | n/a (fee) |
| F-19 | fixed (strict default) | batch idempotency, fan-out, rollback on release failure | **GUARDED · LIVE-BLOCKED** | XR-12 |
| NEW-01 | new | partial-enqueue compensation, orphan no-op, idempotent release | REFERENCE MODEL · LIVE-BLOCKED | XR-12 |
| NEW-02 | new | timestamp-bound HMAC, ±300 s, atomic replay dedupe, redaction | **GUARDED · LIVE-BLOCKED** | XR-12 |
| Currency labels | 18 rows `LIVE_VERIFIED` | 7 evidence categories; no `LIVE_VERIFIED`; CSV regenerated | **FIXED (labels)** | XR-12 |
| Safety guard | — | fail-closed `assertSimulationOnly` | **GUARDED** | n/a |
| Redis | — | no dependency/daemon | **NOT RUN** | — |
| Browser E2E | Round 2 evidence | attempted in Round 3; see test execution | **NOT RUN / see log** | — |

## What “REFERENCE MODEL” means

The change is an audit-only reference implementation in
`src/lib/audit/persistent/`, `src/lib/webhooks/replayProtection.ts`,
`src/lib/audit/safetyGuard.ts` and `prisma/audit-round3/`. It is **not wired**
into the live application, **not** a Prisma production migration, and **not**
deployed. Its purpose is to make the invariant executable and reviewable before
any live change is considered.

## What “GUARDED” means

A live code path or a checked-in config now carries an additional guard or a
regression test. It still does not enable production execution.

## Live status

No defect in this table has been “fixed in production”. Production financial
execution remains blocked.