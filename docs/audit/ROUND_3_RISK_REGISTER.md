# Round 3 — Risk register

| ID | Risk | Severity | Status | Mitigation / next step |
|---|---|---|---|---|
| R3-01 | Live withdrawal double-spend (F-06) | Critical | Model + test green; **live blocked** | XR-12; keep `ENABLE_LIVE_WITHDRAWALS` off |
| R3-02 | Auto-payout double allocation (F-07) | Critical | Model + test green; **live blocked** | XR-12; keep `AUTO_PAYOUT_ENABLED` gated |
| R3-03 | Operator profit double-forward (F-08) | Critical | Atomic guard proven; **live blocked** | XR-12; share lock with payout path |
| R3-04 | Refund over-allocation (F-09) | High | Model + test green; **live blocked** | XR-12 |
| R3-05 | No certified double-entry ledger (F-10) | High | Reference model + PG; **not production** | XR-01 external accounting review |
| R3-06 | ₹10 payout fee `$0.12` fallback (F-16) | Medium | **Fixed** (no arithmetic fallback) | Keep source-scan test in CI |
| R3-07 | Partial mass-payout enqueue (NEW-01) | High | Compensation proven; **live blocked** | XR-12 |
| R3-08 | Webhook replay (NEW-02) | High | Signature + dedupe proven | XR-12 |
| R3-09 | Tax treatment (GST/TDS/VAT) | High | `TAX_POLICY_UNVERIFIED` | Operator + tax counsel |
| R3-10 | Production database never exercised | High | Not tested by design | Staging restore + XR-04 |
| R3-11 | Redis integration absent | Medium | **NOT RUN** | No Redis dependency/daemon; queue is in-memory |
| R3-12 | Browser E2E not executed | Medium | **NOT RUN** (see test execution) | Provide a bootable synthetic env |
| R3-13 | Exposed `ghp_...` token | High | **UNRESOLVED** | Revoke + rotate now |
| R3-14 | `SENTRY_AUTH_TOKEN` absent | Low | Accepted | Source maps skipped |
| R3-15 | Legal pages `noindex` decision | Medium | **UNANSWERED** | XR-05 legal review |
| R3-16 | ₹699 Pro price | Medium | **PROVISIONAL** | Operator confirmation |
| R3-17 | UTC monthly-period boundary | Medium | **UNCONFIRMED** | Operator confirmation |
| R3-18 | Independent specialist review | Critical | **PENDING** | XR-01/XR-12/XR-13 |

## Rule

Nothing in this register authorises production financial execution. The
reference implementations exist to make the invariants reviewable; they are not
a deployment.