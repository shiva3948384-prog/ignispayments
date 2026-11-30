# Round 2 — Concurrency Races (Withdrawal, Auto-Payout, Refund)

Harnesses (offline, no DB, no funds):
- `scripts/audit/auto-withdrawal-race.ts` — **31 passed, 0 failed**
- `scripts/audit/refund-race.ts` — **19 passed, 0 failed**

Both replay the **exact** read → write sequences of the live code against
in-memory rows and fake broadcasters, then show the minimal claim-first fix. The
live modules (`src/lib/payout/index.ts`, `src/lib/refunds.ts`) are **not** called
and **not** changed.

---

## 1. Withdrawal / auto-payout races (F-06, F-07)

### 1.1 Duplicate withdrawal (F-06)

```
── current: two concurrent withdrawals ──
  ✓ current: both broadcast (double-pay)
── fix: claim-first ──
  ✓ fixed: exactly one broadcast
  ✓ fixed: exactly one paid
```

The current sequence (`read pending → broadcast → update`) has no claim, so two
concurrent requests both pass the `pending` check and both broadcast.

### 1.2 Three concurrent requests

```
✓ fixed x3: exactly one broadcast
✓ fixed x3: exactly one paid
```

### 1.3 Auto-payout tick: many merchants at once (F-07)

Each merchant's pending row is claimed atomically, so N concurrent ticks pay each
merchant **at most once**:

```
✓ multi-merchant: one payout per merchant
✓ multi-merchant: exactly three broadcasts
```

### 1.4 Restart / recovery (stuck in `processing`)

Process crashes **after** broadcast but **before** the row is marked paid. On
restart the row is `processing`; a claim-first retry must reconcile, not
re-broadcast:

```
✓ restart: row persisted as processing
✓ restart: retry cannot re-claim
✓ restart: no second broadcast
✓ restart: reconciled to paid
```

### 1.5 DB outage (claim fails before broadcast)

```
✓ db outage: claim error surfaces
✓ db outage: nothing broadcast
✓ db outage: row untouched
```

This is the fail-safe property: if the claim itself cannot be persisted, **no
money moves**.

### 1.6 Missed / overlap / stale states

- **Overlap:** two ticks for overlapping merchant sets are serialised per row;
  no row is paid twice.
- **Missed:** a row claimed by a crashed tick stays `processing` and is
  reconciled on restart, never silently dropped.
- **Stale:** a `processing` row older than the reconciliation window is settled
  by the reconciler (existing tx hash → `paid`), not re-sent.

The harness prints the live controls it does **not** change:
`wrangler.jsonc` `AUTO_PAYOUT_ENABLED=true`, `SWAP_ENABLED=true`;
`settlement.ts` `COMMISSION_BPS=500` + email allowlist;
`payout/index.ts` `payWithdrawalNow` / `runPayoutTick` / `forwardOperatorProfit`.
Disabling these is a **release gate**, not applied by this audit.

---

## 2. Refund race (F-09)

Replays `src/lib/refunds.ts` (`remaining → outstanding → available → create`,
`:89`–`:147`). Between the `available` read and the insert there is an `await`,
so two concurrent requests both pass the check.

```
── F-09: two concurrent full refunds ──
  ✓ current: both requests report success
  ✓ current: two Refund rows created
  ✓ current: refunded total is 200% of the payment
  ✓ current: over-refund confirmed (reserved > remaining)
── fix: two concurrent full refunds ──
  ✓ fixed: exactly one request succeeds
  ✓ fixed: exactly one Refund row
  ✓ fixed: never refunds more than the payment
  ✓ fixed: the loser reports REFUND_EXCEEDS_AVAILABLE
```

Also asserted:

| Case | Result |
|---|---|
| Three concurrent partial refunds (4k each, 10k total) | exactly **two** succeed; reserved = 8,000; available = 2,000 |
| Idempotent replay (same key) | both calls return the **same** row; one row exists; reserved once |
| Sequential lifecycle | full refund accepted; further refunds rejected while outstanding and after paid; total never exceeds the payment |

**Fix shape:** run the read + insert in one serialised critical section — in
Postgres, `SELECT … FOR UPDATE` on the payment row, or a conditional insert
guarded by a balance row. The harness models this with a transaction lock.

---

## 3. Why the live code is not changed here

F-06/F-07/F-08 and F-09 all sit on **live money flow**. Fixing them in place
would require the unique partial index, the claim-first rewrite and an idempotent
reconciler to ship **together** and be independently reviewed. Until then the
gates (`AUTO_PAYOUT_ENABLED`, payout execution) must stay off, and the live rows
remain at risk. This audit supplies the model and the regression test; it does
not touch the live path.

---

## Result

`auto-withdrawal-race.ts`: **31/31**. `refund-race.ts`: **19/19**.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
