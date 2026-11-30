# Auto-Withdrawal Review

**Harness:** `scripts/audit/auto-withdrawal-race.ts`
**Command:** `npx tsx scripts/audit/auto-withdrawal-race.ts`
**Result:** **20 passed, 0 failed** (exit 0, 0.3 s)
**Isolation:** an in-memory withdrawal row + a fake broadcaster with an artificial delay. It replays the **exact read → broadcast → update** sequence of `src/lib/payout/index.ts`. No Prisma, no RPC, no hot wallet, no funds.

---

## 1. The live sequence being modelled

`payWithdrawalNow` (`src/lib/payout/index.ts:371-428`):

```
findUnique(id)               // :384  read status
if (status !== "pending")    // :398  check
payUsdtFromHotWallet(...)    // :417  BROADCAST (money leaves)
withdrawal.update(paid)      // :418  write result
```

`runPayoutTick` (`:184-333`):

```
findFirst({ status: "pending" })   // :238  check
withdrawal.create({ status: "pending" })  // :269  create (no unique constraint)
payUsdtFromHotWallet(...)          // :280  broadcast
withdrawal.update(paid)            // :281  write result
```

`forwardOperatorProfit` (`:448-494`):

```
usdtBalanceOf(hot)                 // :463  read balance
getTotalMerchantLiability()        // :468  read liability
payUsdtFromHotWallet(admin, surplus)  // :484  send surplus
```

All three are **check-then-act** with an `await` between the check and the act, and **no lock / no atomic compare-and-set**.

## 2. What the harness proves

### 2.1 Concurrent instant withdrawals (`:`, group 1)

| Assertion | Expected (current) |
|---|---|
| Two concurrent `payWithdrawalNow` on one row → broadcasts | **2** |
| Row ends `paid` (both saw `pending`) | ✓ |

**Consequence:** a merchant who double-clicks "Withdraw" (or a retried HTTP request) can be **paid twice** from the hot wallet.

### 2.2 Claim-first fix (group 2)

A single atomic `claim(pending → processing)` before broadcast:

| Assertion | Expected (fixed) |
|---|---|
| Broadcasts | **1** |
| Callers reporting paid | **1** |
| Row ends `paid` | ✓ |

### 2.3 Broadcast succeeds, DB write fails (groups 3–4)

| Current | Fixed |
|---|---|
| Row stays **`pending`** after a failed write | Row is **`processing`**, not payable again |
| Retry broadcasts a **second** time (double-pay) | Retry **cannot claim** `processing`; zero extra broadcasts |

**Consequence today:** a transient DB error *after* a successful on-chain send leaves the row re-payable. This is the worst-case double-spend.

### 2.4 Auto-payout tick check-then-create (group 5)

| Assertion | Expected |
|---|---|
| Two concurrent ticks → payouts created | **2** (current) |
| With a unique partial claim → payouts | **1** (fixed) |

**Consequence today:** two cron invocations (overlap, retry, or manual + cron) can create **two withdrawals for the same merchant balance**.

### 2.5 `forwardOperatorProfit` concurrency (group 6)

| Assertion | Current | Fixed |
|---|---|---|
| Surplus forwarded by two ticks | **2× the surplus** | **1×** |
| Hot wallet after | 8,000 vs 9,000 liability | exactly 9,000 |
| Operator sent merchant money | **yes (shortfall 1,000)** | no |

**Consequence today:** two overlapping forwards send the same surplus twice, pushing the hot wallet **below merchant liability** — i.e. the operator pays themselves with merchant funds.

## 3. Live controls observed (evidence, not a test)

| Control | Value | Location |
|---|---|---|
| Auto-payout enabled | `"true"` | `wrangler.jsonc:30` |
| Swap enabled | `"true"` | `wrangler.jsonc:26` |
| Withdrawal commission | 500 bps (5%) | `settlement.ts:25` |
| Zero-commission allowlist | one hardcoded email | `settlement.ts:32` |
| Instant payout fn | `payWithdrawalNow` | `payout/index.ts:371` |
| Cron auto-pay fn | `runPayoutTick` | `payout/index.ts:184` |
| Profit forward fn | `forwardOperatorProfit` | `payout/index.ts:448` |

**Disabling these is a release gate, not something this audit applied.**

## 4. Required remediation (before any live payout)

1. **Claim-first on withdrawals.** Add a `status: pending → processing` conditional `UPDATE ... WHERE id = ? AND status = 'pending'` and proceed only if one row changed. Never reset `processing` to `pending` after a broadcast; let a reconciliation job resolve `processing` rows by `txid`.
2. **Unique partial index** on `Withdrawal(merchantId) WHERE status IN ('pending','processing')` (or an equivalent claim row) so `runPayoutTick` cannot create two payouts for one balance.
3. **Serialize `forwardOperatorProfit`** with the same lock/claim used by payouts, and recompute balance − liability **inside** the lock immediately before sending.
4. **Persist the txid before/at broadcast** where possible, and make every retry idempotent on `txid`/`nonce`.
5. The **proposed** mass-payouts worker already implements claim-first (`claimItem` from `["queued"]` only); the live withdrawal path does **not**. The fix should reuse that pattern.

## 5. Verdict

The live auto-withdrawal/payout path has **three critical concurrency defects** (F-06, F-07, F-08). They are demonstrated deterministically by this harness. They are **not** fixed by this audit because they touch live money flow. **Live payout must remain blocked** until claim-first + unique index + serialized forwarding are shipped and independently reviewed.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**