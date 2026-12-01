# Round 3 — Final remaining actions

Everything below is an **operator or external** action. None is an engineering
task that can be closed inside this repository without authorisation.

## Blocking before any production financial execution

| # | Action | Owner | Exact blocker |
|---|---|---|---|
| 1 | Revoke and rotate the exposed `ghp_...` token | Operator | Token still valid until revoked |
| 2 | Independent accounting review (XR-01) | External accountant | No sign-off |
| 3 | Independent withdrawal/payout/webhook review (XR-12) | Specialist + legal | No sign-off |
| 4 | Smart-contract review (XR-13) | Blockchain auditor | Contracts unaudited |
| 5 | Confirm ₹699 Pro price | Operator | Marked `PROVISIONAL` |
| 6 | Confirm UTC monthly-period boundary | Operator | Unconfirmed |
| 7 | Decide legal-pages `noindex` policy | Legal (XR-05) | Unanswered |
| 8 | Set GST/TDS/VAT policy | Tax counsel | `TAX_POLICY_UNVERIFIED` |
| 9 | Provide `SENTRY_AUTH_TOKEN` for source maps | Operator | Absent |
| 10 | Staging restore + real reconciliation (XR-04) | Operator + accountant | No production-like data used |

## Test/environment gaps

| # | Action | Exact blocker |
|---|---|---|
| 11 | Run Redis integration | No Redis client/server dependency and no `redis-server`/`redis-cli`/`docker` binary exists; the queue is in-memory by design |
| 12 | Run browser E2E | See `ROUND_3_TEST_EXECUTION.md` for the exact attempt result |
| 13 | Open the PR | `gh` CLI is not installed and `master` is a protected branch (PR required). Changes are pushed to `round-3-audit`; open the PR manually. |

## Push state

* Local commit: `109c86975e50ff973f3f7011945b0d366c998607`
* Branch pushed: `round-3-audit` (remote SHA verified identical to local)
* PR link: https://github.com/shiva3948384-prog/ignispayments/pull/new/round-3-audit
* Direct `git push origin master` is rejected: `GH006: Protected branch update failed ... Changes must be made through a pull request ... 5 of 5 required status checks are expected.`

## Deliberately NOT done

* Live withdrawals, ChangeNOW exchanges, mass payouts or any fund movement.
* Contract deployment.
* Production database access.
* Enabling `ENABLE_LIVE_*` flags.

## Mandatory status

> **ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION
> BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR
> APPROVAL.**