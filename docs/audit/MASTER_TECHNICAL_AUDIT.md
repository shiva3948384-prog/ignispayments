# Master Technical Audit — IgnisPayments

**Audit type:** repository-wide technical, financial, and security audit (Sections 1–21).
**Date:** 2026-11-30
**Repository:** `https://github.com/shiva3948384-prog/ignispayments.git`
**Baseline commit:** `449f01e` (docs(deploy): record Part 1B + Part 3 inert production deploy)
**Live Worker version:** `6b4404e3-cc7f-49fd-ac18-e6473a5b9f1b` — rollback `046d6e57-e9e2-4ecd-b978-74cb78f91a96`
**Working tree during audit:** branch `master` + uncommitted audit/remediation edits (see `REMEDIATION_TRACKER.md`).

> **Status line (binding):**
> **ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**

---

## 1. What this audit is (and is not)

This audit inspected the **actual source in this repository**, not prior audit documents. Every claim below is backed by a file:line reference or a reproducible command whose output is recorded in `TEST_EXECUTION_REPORT.md`.

It is **not** an activation. No live key was used, no contract was deployed, no chain transaction was broadcast, no customer fund moved, no production database was written, and no payout/swap/withdrawal path was switched on. The only network traffic during validation was **loopback HTTP** between an audit script and a mock server it started itself in the same process.

Two classes of code exist in the repo and are treated separately throughout:

| Class | What it is | Wired into the live app? |
|---|---|---|
| **LIVE** | The running gateway: deposits, invoices, sweeps, refunds, the 5%/0.50%/$0.01 legacy pricing, instant withdrawals, auto-payout, cron heartbeat. | **Yes** |
| **PROPOSED (isolated)** | Part 1 fee engine, Part 1B mass-payouts API/worker/webhooks, Part 3 Solidity routers + cross-chain swap service. | **No** — type-checked and tested offline only; no route imports them. |

The selected fee policy is validated **only inside the isolated engine**. The live app still charges the legacy values; that mismatch is documented and gated, not silently changed.

---

## 2. Headline findings

Findings are numbered `F-xx`. Severity is engineering severity for a *production* launch, not for the current inert deployment.

### 2.1 Financial correctness — LIVE

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| F-01 | **High** | Live withdrawal commission is **5%** (`COMMISSION_BPS = 500n`). The selected policy is **0%** gateway on withdrawals. Running both is a 5% overcharge. | `src/lib/settlement.ts:25` |
| F-02 | **High** | Live swap fee is **0.50%** (`DEFAULT_SWAP_FEE_BPS = 50`). The selected policy charges **0.30%** once (swap-partner). | `src/lib/settlement.ts:41` |
| F-03 | **High** | Live buyer gas fee is a **fixed $0.01 per invoice**, not a live/estimated per-chain gas cost. Understates gas on expensive chains. | `src/lib/pricing.ts:97` |
| F-04 | **High** | A **hardcoded email allowlist** (`agarwalnaman240@gmail.com`) receives 0% commission. This is an unauditable pricing override embedded in source. | `src/lib/settlement.ts:32,37` |
| F-05 | **High** | Duplicate/stacked commission risk: pay-in swap fee **and** withdrawal commission **and** (once wired) the proposed gateway fee can all apply to one economic flow. | `settlement.ts:25,41`; `fee/feeEngine.ts:300-303` |

### 2.2 Concurrency / money-safety — LIVE

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| F-06 | **Critical** | `payWithdrawalNow` does **read → broadcast → update** with no claim. Two concurrent requests both see `pending` and both broadcast; a DB failure after broadcast leaves the row `pending` so the next tick re-broadcasts (double-pay). | `src/lib/payout/index.ts:384-421` |
| F-07 | **Critical** | `runPayoutTick` does `findFirst(pending)` → `create(withdrawal)` with **no unique constraint**, so two cron ticks can create two payouts for one merchant balance. | `src/lib/payout/index.ts:238-277` |
| F-08 | **Critical** | `forwardOperatorProfit` reads **hot-wallet balance** and **merchant liability** then sends the surplus with **no lock**. Two concurrent ticks both forward the same surplus, draining merchant float below liability. | `src/lib/payout/index.ts:461-486` |
| F-09 | **High** | `createRefund` does `findMany(outstanding)` → `create(refund)` with no transaction/lock. Two concurrent refunds can both pass the reserved-amount check and over-reserve (balance check is a second, also-unlocked read). | `src/lib/refunds.ts:95-155` |

### 2.3 Accounting — LIVE

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| F-10 | **High** | The balance model is a **derived ledger** (sums computed from `Payment`/`Withdrawal`/`Refund` rows), not an append-only double-entry journal. No period close, no tamper-evidence. This is gate **XR-01**. | `src/lib/settlement.ts` (balance helpers); no `JournalEntry` model in `prisma/schema.prisma` |

### 2.4 Mass payouts / worker — PROPOSED (isolated)

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| F-11 | Medium → fixed in proposal | Original batch fingerprint was a **32-bit FNV-1a** hash; a collision would silently replay the wrong batch. Replaced with **SHA-256** in the isolated service. | `src/lib/payouts/payouts.service.ts` (`hashInput`); reproduced in `MASS_PAYOUTS_TEST_REPORT.md` |
| F-12 | Medium → fixed in proposal | Original estimate fell back to **zero gas / zero liquidity** on oracle failure, **under-quoting** the merchant debit. Now a hard invalid estimate. | `src/lib/payouts/fees.ts:206-235` |
| F-13 | Medium → fixed in proposal | Worker could re-claim an item already `processing`/`confirming` and re-broadcast. Now claims only from `["queued"]` via atomic CAS. | `src/lib/payouts/payout.worker.ts`; `types.ts:146-152` |
| F-14 | Medium → fixed in proposal | Partial queue enqueue left a batch half-created with reserved balance and no jobs. Now compensated: jobs removed, balance released, batch `rejected`, `503 ENQUEUE_PARTIAL`. | `src/lib/payouts/payouts.service.ts` |

### 2.5 Currency claims

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| F-15 | **High (marketing/legal)** | A symbol is not a network. `USDT` exists on BEP20/ERC20/TRC20/etc. Any "350+ currencies" claim must be backed by **fixtures/provider labels**, not live capability. The repo has **18 live-declared pairs** and a generated **360-row synthetic fixture matrix**; only `USDT.BEP20` is live-verified for settlement/withdrawal/payout. | `src/lib/audit/currencyFixtures.ts`; `docs/audit/CURRENCY_CAPABILITY_MATRIX.csv` |

### 2.6 Security posture (summary — detail in `SECURITY_REVIEW.md`)

| Area | State |
|---|---|
| 2FA (TOTP RFC 6238), recovery codes (hashed), revocable sessions, password-change session invalidation | Passing (`auth-test` 69) |
| CSRF origin/referer guard, CSP, HSTS, body-size cap | Passing (`contract-test` 76, `security-test` 46) |
| Webhook signing (HMAC-SHA512, canonical JSON, `timingSafeEqual`) and retry policy | Passing (`payouts` webhook group) |
| Shared rate limiter (DB-backed, atomic RPC, fail-safe) | Passing (`observability` 121) |
| Log redaction (34+ sensitive keys), SSRF allow/deny, error-tracker sink | Passing (`security` 46, `observability` 121) |
| **Exposed GitHub token** (`ghp_…`) observed in prior session | **Operator must rotate/revoke** (see `UNRESOLVED_RISKS.md`) |

---

## 3. Evidence index

| Deliverable | Purpose |
|---|---|
| `REMEDIATION_TRACKER.md` | Every change made, with tests that prove it |
| `CURRENCY_CAPABILITY_MATRIX.csv` | 360-row capability matrix (18 live + 342 synthetic) |
| `SELECTED_FEE_POLICY.md` | The exact chosen pricing model |
| `FEE_ENGINE_VALIDATION.md` | 64-assertion policy proof |
| `CHECKOUT_VALIDATION.md` | Live checkout vs selected policy |
| `CHANGENOW_SIMULATION_REPORT.md` | Mock-provider swap proof (45) |
| `AUTO_WITHDRAWAL_REVIEW.md` | Live withdrawal/auto-payout race proof (20) |
| `MASS_PAYOUTS_API_AUDIT.md` | API contract + concurrency review |
| `MASS_PAYOUTS_TEST_REPORT.md` | 108 HTTP + 171 unit assertions |
| `FINANCIAL_ACCOUNTING_REVIEW.md` | Double-entry reference + XR-01 gap (31) |
| `WORKER_COVERAGE_REPORT.md` | Watcher/payout/convert/webhook/cron coverage |
| `DATABASE_INTEGRITY_REPORT.md` | Schema, migrations, uniqueness, transactions |
| `SECURITY_REVIEW.md` | Auth, session, CSRF, webhook, redaction, SSRF |
| `TEST_EXECUTION_REPORT.md` | Exact commands, counts, durations, exit codes |
| `UNRESOLVED_RISKS.md` | Open risks, owners, gates |

---

## 4. Verification method

1. **Read the real code.** Every finding cites a file and line in this repository.
2. **Reproduce behaviour, don't assert it.** Concurrency and fee behaviour are demonstrated by runnable harnesses under `scripts/audit/` that print `N passed, 0 failed.` and exit `0`.
3. **Isolate everything.** Harnesses use in-memory stores, fake clocks, mock gas/price/swap oracles, and loopback HTTP. Nothing touches a real chain, provider, database, or secret.
4. **Do not weaken tests.** Where the original suite asserted an unsafe behaviour (zero-gas under-quote), the assertion was **strengthened** to require invalidation, and the baseline count was updated upward, not downward.
5. **Run every safe suite** and record command, duration, count, exit code (`TEST_EXECUTION_REPORT.md`).

## 5. Conclusion

- The **isolated proposed engine** satisfies the selected fee policy and the mass-payouts concurrency requirements under exhaustive offline testing.
- The **live gateway** still carries the legacy 5% / 0.50% / $0.01 / email-exemption pricing **and** three critical payout/forwarding races. These are **not** changed by this audit because doing so would alter production money flow without approval. They are recorded as release blockers.
- Contracts remain **UNAUDITED**. XR-12 and XR-13 remain `EXTERNAL_REVIEW_REQUIRED`.
- No production financial execution is enabled by this work.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**