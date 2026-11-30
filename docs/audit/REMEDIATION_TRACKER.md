# Remediation Tracker

Every code change made during this audit, the reason, the exact location, and the test that proves it. Nothing here activates live financial execution. All changes are in **isolated / proposed** paths except where explicitly marked **test-only**.

**Baseline commit:** `449f01e`. Changes are uncommitted on `master` at the time of writing.

---

## 1. Source changes (production candidates, still inert)

### R-01 — Swap must carry exactly one 0.30% fee (never 0.60%)

- **File:** `src/lib/fee/feeEngine.ts`
- **Problem:** a `SWAP` on `PRO` (or `FREE` above the monthly cap) added the **0.30% gateway fee on top of** the 0.30% swap-partner fee → 0.60% total. Comment at `feeEngine.ts:300` records this.
- **Fix:** introduced `chargeGateway = gatewayApplies && !isSwap` (`feeEngine.ts:303`) and routed every gateway computation/line item through `chargeGateway` (`:361, :378, :409, :459`).
- **Proof:** `scripts/audit/fee-policy-validation.ts` ("single swap mechanism"); `scripts/audit/changenow-simulation.ts` (gateway = 0 on a swap; total = 130 not 160); `scripts/fee-engine-test.ts` (80/80).

### R-02 — Quote must not outlive the provider's `validUntil`

- **File:** `src/lib/fee/feeEngine.ts` (`:291-297`, `:338-347`, `:477-479`)
- **Problem:** the DTO always advertised `now + ttlSeconds`, even if the backing provider quote expired sooner; a stale quote could be presented as valid.
- **Fix:** `expiresAtMs` starts at `now + ttl`; for a swap it is clamped to `min(engine TTL, provider validUntil)`, and an **already-expired** provider quote pushes `SWAP_QUOTE_EXPIRED` into `errors` (quote becomes invalid).
- **Proof:** `changenow-simulation.ts` "quote expiry" group (3 assertions).

### R-03 — Free-tier allowance split into before/after

- **File:** `src/lib/fee/feeEngine.ts` (`:80-84`, `:355-376`, `:490-491`, `:520`)
- **Problem:** a single `remainingFreeInr` was ambiguous (before or after this invoice).
- **Fix:** kept `remainingFreeInr` as the **pre-invoice** allowance (baseline tests depend on `50000000` / `500`), added `remainingFreeAfterInr` as the **post-invoice** remainder, and clarified the receipt wording.
- **Proof:** `fee-engine-test.ts` baseline assertions unchanged and still pass (80/80); `fee-policy-validation.ts` boundary group.

### R-04 — Under-quoting is now a hard error (mass payouts estimate)

- **File:** `src/lib/payouts/fees.ts` (`:206-235`)
- **Problem:** on gas-oracle or swap-quote failure the estimate fell back to **zero** gas/liquidity, which *understates* the total debit, letting the balance check pass and the payout overdraw.
- **Fix:** `GAS_ESTIMATE_UNAVAILABLE`, `SWAP_QUOTE_FAILED` and `SWAP_QUOTE_UNAVAILABLE` are pushed to **`errors`** (not only `warnings`), so `valid === false`.
- **Proof:** `payouts-test.ts` two assertions strengthened to require invalidation; **171/171** pass.

### R-05 — Network-aware payout routing + recipient validation hook

- **File:** `src/lib/payouts/fees.ts` (`:44-60`, `:103-119`, `:162-168`)
- **Problem:** DIRECT vs CROSS_CHAIN was decided by **string equality on the symbol**, so `USDT` on BEP20 vs `USDT` on TRC20 could be mis-routed as a direct transfer.
- **Fix:** optional `canonicalAsset(currency, network)` decides the route; optional `validateRecipient(r)` rejects `NETWORK_MISMATCH` / `ADDRESS_INVALID` / `UNSUPPORTED_ROUTE` before any money moves. Fallback remains exact-id equality (safe for canonical ids).
- **Proof:** `mass-payouts-http.ts` "route: USDT.TRC20 vs USDT.BEP20 is CROSS_CHAIN"; "estimate: id/network mismatch rejected"; "estimate: bad address rejected".

### R-06 — SHA-256 request fingerprint (was 32-bit FNV-1a)

- **File:** `src/lib/payouts/payouts.service.ts` (`hashInput`, exported)
- **Problem:** a **32-bit** hash has a birthday-bound of ~77k payloads at 50%; a collision would **silently replay the first batch** instead of raising an idempotency conflict.
- **Fix:** SHA-256 (64 hex chars), deterministic across Node/Workers.
- **Proof:** `mass-payouts-http.ts` fingerprint group: proves fixed-length suffixes are **injective** under FNV-1a (so the old test looked green on sequential data) but **variable-length payloads do collide**, and SHA-256 does **not** for the same pair.

### R-07 — Atomic balance reservation + release

- **File:** `src/lib/payouts/payouts.service.ts`; ports in `src/lib/payouts/types.ts` (`:172-193`)
- **Problem:** `availableUsdCents()` check → write batch, no lock. Two concurrent creates both pass and over-commit.
- **Fix:** optional `reserveUsdCents` (single conditional UPDATE in production) is used when present; the reservation is **released** on any later failure (`createBatch` catch). `releaseUsdCents` added for compensation.
- **Proof:** `mass-payouts-http.ts` "concurrency: one 201 and one 402", "only one batch persisted".

### R-08 — Partial-enqueue compensation

- **File:** `src/lib/payouts/payouts.service.ts`
- **Problem:** if enqueuing item N failed, earlier jobs stayed live and the balance stayed reserved → a half-executed batch.
- **Fix:** track `enqueuedIds`; on failure call `queue.remove` for each, mark batch `rejected`, release the reservation, throw `503 ENQUEUE_PARTIAL`.
- **Proof:** `mass-payouts-http.ts` partial-enqueue group (jobs removed, balance released, status rejected).

### R-09 — Worker claims only `queued` items (atomic CAS)

- **File:** `src/lib/payouts/payout.worker.ts`; port `src/lib/payouts/types.ts:146-152`
- **Problem:** a read-then-write `status = "processing"` let two deliveries of the same job both proceed and both broadcast.
- **Fix:** when `store.claimItem` exists, claim from **`["queued"]` only**. A duplicate delivery that finds the item `processing`/`confirming` exits without touching money.
- **Proof:** `mass-payouts-http.ts` "worker double-broadcast race blocked"; `payouts-test.ts` worker group (171/171).

---

## 2. New isolated test/proof artefacts (no production wiring)

| Path | Purpose | Result |
|---|---|---|
| `src/lib/audit/currencyFixtures.ts` | 18 live pairs + deterministic fixtures to 360; CSV export | used by R-10 |
| `src/lib/audit/simulationPolicy.ts` | Selected policy constants + legacy-conflict register | used by R-10 |
| `src/lib/audit/accounting.ts` | Double-entry reference ledger | used by R-11 |
| `scripts/audit/fee-policy-validation.ts` | 64-assertion policy proof | 64 / 0 |
| `scripts/audit/currency-matrix.ts` | 25-assertion currency proof + writes CSV | 25 / 0 |
| `scripts/audit/changenow-simulation.ts` | 45-assertion mock ChangeNOW/1inch proof | 45 / 0 |
| `scripts/audit/accounting-integrity.ts` | 31-assertion ledger proof | 31 / 0 |
| `scripts/audit/auto-withdrawal-race.ts` | 20-assertion live-race model | 20 / 0 |
| `scripts/audit/mass-payouts-http.ts` | 108-assertion loopback HTTP proof | 108 / 0 |

### R-10 — Currency capability matrix (no fabricated "350+ live")

- **Files:** `src/lib/audit/currencyFixtures.ts`, `scripts/audit/currency-matrix.ts`, `docs/audit/CURRENCY_CAPABILITY_MATRIX.csv`
- **Fix:** 18 **live-declared** pairs (all real, all with a named network) + deterministic `PROVIDER_FIXTURE` / `SYNTHETIC_FIXTURE` rows to a target of **360**. Only `USDT.BEP20` is marked live settlement/withdrawal/payout. The seven capabilities (checkout, deposit, exchange, swap, settlement, withdrawal, payout) are tracked **separately**.
- **Proof:** `currency-matrix.ts` (25 / 0): symbol ≠ network, USDT spans >1 network, 360 rows, unique ids, capability separation, CSV header integrity.

### R-11 — Double-entry reference + schema-gap proof

- **Files:** `src/lib/audit/accounting.ts`, `scripts/audit/accounting-integrity.ts`
- **Fix:** models pay-in / swap / mass-payout / withdrawal / refund as balanced journal entries; proves `sum(all accounts) === 0`, `assets === liabilities`, pass-through ≠ revenue, and that the **live and proposed Prisma schemas have no journal model** (XR-01 gap).
- **Proof:** `accounting-integrity.ts` (31 / 0).

---

## 3. Test-only harness hardening (not product behaviour)

### T-01 — Loopback harness must avoid undici "bad ports"

- **File:** `scripts/audit/mass-payouts-http.ts`
- **Problem:** this machine's ephemeral range is **1024–15000** (confirmed: `netsh int ipv4 show dynamicport tcp`). `server.listen(0)` can therefore return a port undici refuses to `fetch` (6000, 6665–6669, 10080, …), producing an intermittent `TypeError: fetch failed → bad port`.
- **Fix:** `listenPublic()` re-binds until the assigned port is outside the blocked set; the server is closed with `closeAllConnections()` so the process exits cleanly.
- **Impact:** removes flakiness only; no assertion changed. Result rose from **105/106** to **108/0** (the +2 are the previously-unreached fingerprint assertions; +1 is the newly-reached tail).

### T-02 — Two baseline assertions strengthened (not weakened)

- **File:** `scripts/payouts-test.ts`
- The two under-quote tests that previously expected a zero-gas "valid" estimate now expect **invalid** (R-04). The file's total assertion count did not decrease (171).

---

## 4. Deliberately NOT changed (production financial code)

These were **reviewed and left as-is** because changing them alters live money flow, which requires operator approval. They are recorded as release blockers.

| Item | Location | Why untouched |
|---|---|---|
| 5% withdrawal commission | `src/lib/settlement.ts:25` | Live pricing; changing it is a business decision, not an audit fix |
| 0.50% swap fee | `src/lib/settlement.ts:41` | Live pricing |
| Fixed $0.01 gas | `src/lib/pricing.ts:97` | Live buyer pricing |
| Hardcoded email exemption | `src/lib/settlement.ts:32` | Live pricing override; must be replaced by a DB-backed, auditable rule |
| `SWAP_ENABLED=true`, `AUTO_PAYOUT_ENABLED=true` | `wrangler.jsonc:26,30` | Live feature flags; disabling is a release gate |
| `payWithdrawalNow` / `runPayoutTick` / `forwardOperatorProfit` races | `src/lib/payout/index.ts` | Live payout path; fix must ship together with a DB claim + unique index |
| Derived-balance ledger (no journal) | `src/lib/settlement.ts` | Schema/accounting migration, gated by XR-01 |

## 5. Change summary

```
 scripts/payouts-test.ts            |  13 +++-
 src/lib/fee/feeEngine.ts           |  41 ++++++++++--
 src/lib/payouts/fees.ts            |  52 ++++++++++++++-
 src/lib/payouts/payout.worker.ts   |  29 +++++++--
 src/lib/payouts/payouts.service.ts | 133 ++++++++++++++++++++++++++----------
 src/lib/payouts/types.ts           |  39 +++++++++++
 + new: src/lib/audit/*, scripts/audit/*, docs/audit/*
```

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**