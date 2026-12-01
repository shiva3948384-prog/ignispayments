# FINAL — Unresolved risks and dependencies

This file is deliberately blunt. Anything not proven is listed as not proven.

## Blocking production financial execution

| # | Risk | Severity | Status | Owner / gate |
|---|---|---|---|---|
| 1 | Live withdrawal/auto-payout/refund paths still use read-then-write; fixes are **reference models only** | Critical | NOT WIRED (live) | Engineering + XR-12 |
| 2 | Exposed `ghp_...` GitHub token | Critical | **UNRESOLVED** | Operator must revoke + rotate |
| 3 | Independent accounting review | Critical | EXTERNAL REVIEW REQUIRED | XR-01 |
| 4 | Withdrawals / payouts / webhooks specialist review | Critical | EXTERNAL REVIEW REQUIRED | XR-12 |
| 5 | Smart-contract review | Critical | EXTERNAL REVIEW REQUIRED | XR-13 |
| 6 | Mass Payouts endpoints not mounted; no production queue adapter | High | NOT WIRED | XR-12 |
| 7 | No inbound provider webhook route exists to protect | High | NOT WIRED | XR-12 |
| 8 | Redis persistent-queue verification not run | High | NOT RUN | XR-12 |
| 9 | GST/TDS/VAT unverified | High | `TAX_POLICY_UNVERIFIED` | Operator + tax counsel |
| 10 | Production merchant balances not migrated to a journal | High | NOT DONE (by design) | XR-01 |

## Dependency security (`npm audit --omit=dev`)

`npm audit` exited **1** with **6 high, 0 critical** production vulnerabilities:

| Package | Severity | Via |
|---|---|---|
| `zod` | high | memory exhaustion validating oversized constrained collections |
| `@ton/ton` | high | depends on vulnerable `zod` |
| `effect` | high | ReDoS in `Schema.TemplateLiteral` compiled regex |
| `deepmerge-ts` | high | stack exhaustion on recursive object graphs |
| `prisma` | high | depends on `@prisma/config` → vulnerable chain |
| `@prisma/config` | high | `deepmerge-ts` / `effect` |

Recommended action: upgrade `zod`, `effect`, `deepmerge-ts`, and the Prisma
toolchain in a dedicated dependency PR with the full suite re-run. This was
**not** done here because an unverified bulk upgrade could break the build; the
finding is reported rather than hidden.

## Operator decisions still open

| # | Decision | Current state |
|---|---|---|
| 11 | ₹699 Pro price | `PROVISIONAL` (`PRO_MONTHLY_FEE_PROVISIONAL = true`) |
| 12 | UTC vs IST monthly billing boundary | Reference uses UTC; unconfirmed |
| 13 | Legal-pages `noindex` policy | Unanswered (XR-05) |
| 14 | `SENTRY_AUTH_TOKEN` for source maps | Absent |
| 15 | Open the PR | `gh` CLI absent; `master` is a protected branch |

## Test/environment gaps

| # | Gap | Exact blocker |
|---|---|---|
| 16 | Redis integration | No Redis client/server/dependency; no `redis-server`/`redis-cli`/`docker` |
| 17 | Full payment-lifecycle browser E2E | Browser suite covers public/auth/a11y/responsive; full checkout→payout flow not scripted |
| 18 | Remote GitHub CI status | `gh` CLI absent; `master` protected (5 required checks) |
| 19 | Live provider capability verification | No provider call permitted; capabilities stay `PROVIDER_CAPABILITY_UNVERIFIED` |

## What is genuinely fixed this round

* **Evidence export bug**: `.gitignore` `*.log` was silently dropping 8 of 9
  Round 3 evidence files from any source export. Fixed with negation +
  `.txt` evidence + SHA-256 manifest + verifier.
* **Safety guard integration**: `assertSimulationOnly` is now enforced in the
  worker bootstrap (simulation mode) and in the two money harnesses
  (`postgres-round3.ts`, `mass-payouts-http.ts`), not just its own test.
* **F-16** remains fixed (no `$0.12` arithmetic fallback).
* **Production-safe shell deploy**: branch `production-safe` (`009b6d1`) is live
  at `ignispayments.in` with `SWAP_ENABLED=false`, `AUTO_PAYOUT_ENABLED=false`
  and `"crons": []`. Worker version `cb25b69b-5e99-44db-84ae-6d0cc5a4fd64`;
  served `BUILD_ID` matches the local build. This is a website/API shell only —
  no scheduled or automatic money path is active.

## Rule

Nothing here authorises production financial execution. The reference
implementations make invariants reviewable; they are not the money deployment.
The live shell runs with every money automation flag OFF and no cron trigger.
