# FINAL REMEDIATION REPORT — IgnisPayments

**Round:** final consolidated technical remediation (application integration,
security and verification).
**Posture:** isolated development and simulation only. No live funds moved, no
contract deployed, no production resource touched.

> **ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION
> BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR
> APPROVAL.**

---

## 1. Executive summary

Round 4 verifies the Round 1–3 state against the **actual source**, fixes the
one defect that had made every prior evidence export untrustworthy, and
integrates the simulation safety guard into real entry points. It does **not**
pretend that the racy live money paths are fixed or that the proposed APIs are
production endpoints.

Three things are genuinely done this round:

1. **Evidence-export bug fixed.** `.gitignore` ignored `*.log`, so 8 of the 9
   Round 3 evidence files never entered git and were absent from any source
   export. Fixed with an explicit negation, `.txt` final evidence and a SHA-256
   verifier.
2. **Safety guard integrated.** `assertSimulationOnly` now runs in the worker
   bootstrap (simulation mode) and in the two money harnesses — not only in its
   own test.
3. **Fresh, reproducible evidence** captured for every safe suite, build and the
   browser E2E.

Everything else that touches money is reported as **NOT WIRED / NOT RUN /
EXTERNAL REVIEW REQUIRED**, not as "fixed".

## 2. Verified starting repository state

| Fact | Value | How verified |
|---|---|---|
| Branch at start | `round-3-audit` | `git branch` |
| HEAD at start | `1916b2d` | `git log` |
| Tracked files | **507** | `git ls-files` |
| Working tree | clean | `git status` |
| Currency symbols / rows | **360 / 812** | `currency-capability-r3.ts` |
| Checkout pairs / symbols | **18 / 15** | same |
| `SWAP_ENABLED` / `AUTO_PAYOUT_ENABLED` (shipped) | `true` / `true` | `wrangler.jsonc` |
| Round 3 evidence tracked | **1 of 9** (`*.log` ignored) | `git ls-files` |

## 3. Defects identified (this round's tracker)

See `FINAL_ISSUE_TRACKER.csv` for the full table. Counts:

* **1 defect fixed** this round: `EVIDENCE-EXPORT`.
* **1 defect integrated**: `SAFE-GUARD` (guard wired into real entry points).
* **1 defect remains fixed from Round 3**: `F-16`.
* **7 critical/high defects remain reference-model only / not wired**: F-06,
  F-07, F-08, F-09, F-10, F-19, NEW-01, NEW-02.
* **4 legacy pricing conflicts** remain in live modules (tracked, not fixed).
* **2 infrastructure gaps**: Redis (NOT RUN), remote CI (NOT VERIFIED).
* **1 dependency finding**: 6 high production vulnerabilities.

## 4. Actual source corrections (exact files)

| File | Change |
|---|---|
| `.gitignore` | added `!docs/audit/evidence/**` and `/**/*` negations after `*.log` |
| `scripts/watcher.ts` | fail-closed preflight: when `AUDIT_SIMULATION=1`, `inspectSafety` must pass or the worker exits 1 |
| `scripts/audit/postgres-round3.ts` | declares simulation + calls `assertSimulationOnly(process.env)` before any DB work |
| `scripts/audit/mass-payouts-http.ts` | same guard before the HTTP harness |
| `scripts/audit/final-evidence.mjs` | new: sanitize + SHA-256 manifest exporter (`.txt`) |
| `scripts/audit/verify-evidence.mjs` | new: verifies every manifest entry exists and matches |

No application financial logic was changed to "make a test pass". The live
withdrawal/auto-payout/refund read-then-write paths are **untouched**.

## 5. Remaining critical defects (honest status)

| ID | What a reader might wrongly believe | Reality |
|---|---|---|
| F-06 | "duplicate withdrawal fixed" | fixed in the **reference model**; live `payout/index.ts` still read→broadcast→update |
| F-07 | "auto-payout safe" | reference model only; live `runPayoutTick` unchanged |
| F-08 | "operator profit safe" | reference model only; live `forwardOperatorProfit` unchanged |
| F-09 | "refunds safe" | reference model only; live `createRefund` still read-then-write |
| F-10 | "double-entry ledger live" | audit-only schema; **not** a Prisma migration |
| F-19/NEW-01 | "mass payouts live" | service/worker guarded and HTTP-tested; **routes not mounted** |
| NEW-02 | "webhook replay live" | module + dedupe tested; **no inbound route exists** |

## 6. Accounting integration

Reference journal (`src/lib/audit/persistent/accounts.ts` +
`prisma/audit-round3/0001_audit_journal.sql`) persisted on disposable
PostgreSQL: 14 accounts, balanced-at-commit, immutable entries, idempotent,
trial balance true, **7/7 merchants reconciled**. **PERSISTENCE TESTED**, **not
wired** to live settlement. XR-01 preserved.

## 7. Withdrawal and refund safety

Races proven on PostgreSQL (see §13): 2-/10-way withdrawal claims → one winner;
auto-payout 5/10 debits; operator surplus never negative; refunds never exceed
captured. These are **reference-model proofs**, not live-path fixes.

## 8. Selected pricing validation

Free ₹0/₹0, 0% to ₹5,00,000 then 0.30% excess; Pro 0.30% + ₹699 provisional;
swap 0.30% once; payout ₹10/recipient at quote-time FX; gas/liquidity variable;
taxes `TAX_POLICY_UNVERIFIED`. Verified by `pricing-consistency.ts` (56) and
`fee-policy-validation.ts` (56). Legacy live values (5% withdrawal, 0.50% swap,
$0.01 gas, email exemption) **remain live and are tracked as conflicts**.

## 9. Currency capability

`FINAL_CURRENCY_CAPABILITIES.csv` = 812 rows, 360 symbols, seven evidence
categories, **0 rows labelled `LIVE_VERIFIED`**, `advertised_as_live=false` on
all rows. USDT.BEP20 is the only settlement/withdrawal/payout-capable row and it
is `MOCK_TESTED` + external review required. No live 350+ claim.

## 10. ChangeNOW integration simulation

`swapRouter.service.ts` is fully implemented against an injected `JsonHttp` and
exercised by `changenow-simulation.ts` and `changenow-lifecycle.ts` (quote,
min-amount, create, status, malformed/timeout/uncertain, fee separation).
**MOCK TESTED**, **not wired** to live conversion, no real key or order.
XR-12/XR-13 preserved.

## 11. Checkout and automatic payment

Covered by the hermetic suites (`checkout-test`, `sweep-test`,
`tolerance-test`) and the browser suite's public/auth pages. **MOCK TESTED /
PARTIALLY IMPLEMENTED** — a full checkout→payment→payout browser lifecycle is
not scripted, and this is stated as a limitation, not a pass.

## 12. Mass Payouts API

Estimate / batch / status are driven through the **real** `createPayoutsController`
+ `PayoutsService` over loopback HTTP (`mass-payouts-http.ts`): auth, ownership,
idempotency (replay/conflict/in-progress), SHA-256 fingerprint, strict safety,
partial-enqueue compensation, worker double-broadcast races, sizes
1/10/50/100/250/500 and rejection of 501/1000. **INTEGRATION TESTED**, **routes
NOT WIRED** to Next. Max 500 recipients enforced.

## 13. Queue and reconciliation

Payout jobs, leases, orphan no-op and compensation are proven on PostgreSQL.
**Redis is NOT RUN** (no dependency/server/docker); in-memory queue tests are not
relabelled as persistent Redis. Reconciliation: trial balance + 7/7 merchants.

## 14. Webhook security

`replayProtection.ts`: timestamp-bound HMAC (SHA-512 default), ±300 s window,
constant-time compare, payload SHA-256, atomic `(merchant,event_id)` dedupe,
redaction. **41** pure assertions + PostgreSQL dedupe. **No inbound HTTP route
is wired**, so there is nothing in production to protect yet — stated plainly.

## 15. PostgreSQL results

* `npm run postgres-test`: **52 passed** (production baseline, disposable).
* `npm run test:postgres:round3`: **152 passed** (audit schema, races, reconcile).
* Production database never touched.

## 16. Redis results

**NOT RUN.** Exact blocker: no Redis client/server dependency and no
`redis-server`/`redis-cli`/`docker` binary. Queue is in-memory by design.

## 17. Browser E2E

**218 / 218** assertions passed (public, auth, a11y serious/critical = 0,
responsive 320–1024 px, no console errors, no failed requests, no CSP
violations). Full payment lifecycle not covered.

## 18. Security review

* Safety guard now fail-closed in worker + harnesses.
* No credential is printed, reused or embedded. Exposed `ghp_...` token remains
  an **operator action** (revoke + rotate), unresolved until independently
  confirmed.
* `npm audit --omit=dev`: **6 high, 0 critical** production vulnerabilities
  (zod, @ton/ton, effect, deepmerge-ts, prisma, @prisma/config). Reported, not
  silently patched.

## 19. Build results

* `npm run build` → exit 0 (78 static pages).
* `npm run cf:build` → exit 0 (`OpenNext build complete`).

## 20. Unique assertion totals (per run)

| Run | Assertions |
|---|---|
| `npm test` (20 files) | **1,196** |
| `npm run test:audit` (13 suites) | **680** |
| `npm run postgres-test` | **52** |
| `npm run test:postgres:round3` | **152** |
| `npm run e2e:browser` | **218** |

These are distinct runs and are intentionally **not** added into one "unique"
number.

## 21. Exact files modified this round

Modified: `.gitignore`, `scripts/watcher.ts`, `scripts/audit/postgres-round3.ts`,
`scripts/audit/mass-payouts-http.ts`.
Added: `scripts/audit/final-evidence.mjs`, `scripts/audit/verify-evidence.mjs`,
`docs/audit/FINAL_*.{md,csv}`, `docs/audit/evidence/final/*`,
and the 8 previously-untracked `docs/audit/evidence/round3/*.log`.

## 22. Git branch and commit

Branch `round-4-final` (from `1916b2d`, HEAD `7a86222`). A follow-up branch
`production-safe` (`009b6d1`) adds the safe-mode deploy config. Both branches are
pushed; `master` is protected and needs a pull request.

## 23. CI status

`.github/workflows/ci.yml` defines five jobs (test, build, edge, database,
docker). **Remote status NOT VERIFIED** — `gh` CLI absent and `master` is
protected (PR + 5 checks required). Local suites are evidence of local runs only.

## 24. Evidence export verification

`docs/audit/evidence/final/` holds 10 sanitized files (typecheck, npm-test,
test-audit, postgres-test, postgres-round3, build, cf-build, browser-e2e,
npm-audit, postgres-round3-evidence.json) plus `manifest.json` and `MANIFEST.md`.
`node scripts/audit/verify-evidence.mjs` → **10 verified, 0 problems**. The
Round 3 `.log` files are now tracked by the git negation and will survive export.

## 25. Remaining operator decisions

1. Revoke/rotate the exposed `ghp_...` token.
2. Confirm ₹699 Pro price (currently `PROVISIONAL`).
3. Confirm UTC vs IST monthly billing boundary.
4. Decide legal-pages `noindex` policy (XR-05).
5. Provide `SENTRY_AUTH_TOKEN` if source maps are wanted.
6. Open the PR (manual link; `gh` absent).

## 26. External review requirements

XR-01 (accounting), XR-02 (custody), XR-04 (reconciliation), XR-05 (legal),
XR-12 (withdrawals/payouts/webhooks), XR-13 (contracts) all remain
`EXTERNAL REVIEW REQUIRED`. No gate was resolved or bypassed.

## 27. Final deployment status

A **production-safe shell deploy** of branch `production-safe` (commit `009b6d1`)
was performed on 2026-12-01 at the operator's explicit request. The live Worker
version is `cb25b69b-5e99-44db-84ae-6d0cc5a4fd64`, and the served `BUILD_ID`
(`9Af9SL1lQYzGH1ZwR4ZeL`) matches the local build. `/`, `/docs`, `/login`,
`/signup` and `/api/health` all return HTTP 200.

**Money automation is OFF in the live Worker:** `SWAP_ENABLED=false`,
`AUTO_PAYOUT_ENABLED=false`, and the cron trigger is disabled (`"crons": []`).
The live Worker therefore cannot auto-swap, auto-payout, forward operator
profit, or run the consolidation/sweep tick on a schedule.

**Live financial execution remains blocked.** The racy live withdrawal/refund
code paths are still unreviewed (F-06/F-07/F-08/F-09), and enabling any money
flag still requires XR-12 (and XR-01/XR-13) sign-off.

> **ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION
> BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR
> APPROVAL.**
