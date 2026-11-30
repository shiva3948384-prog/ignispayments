# Round 2 — ChangeNOW Full Lifecycle Simulation

Harnesses (both offline — no API key, no order, no funds):
- `scripts/audit/changenow-simulation.ts` — **45 passed, 0 failed** (loopback
  HTTP impersonates ChangeNOW v2 + 1inch v6; the fee interaction is checked).
- `scripts/audit/changenow-lifecycle.ts` — **44 passed, 0 failed** (state machine
  and local reconciliation).

The real adapter is **not wired** and **not exercised**. No live API call is
made; no order is created.

---

## 1. Lifecycle coverage

| Stage | Asserted |
|---|---|
| **Discovery** | currency list returned; same symbol on two networks is two entries |
| **Pairs** | same ticker rejected; maintenance/disabled pairs rejected; same-symbol cross-network allowed |
| **Min / max** | below-min and above-max quotes rejected |
| **Quote (standard)** | valid, no `rateId` |
| **Quote (fixed)** | carries a `rateId`, mode recorded |
| **Expiry** | quote expiry carried through; an expired quote cannot create |
| **Create** | fixed without `rateId` rejected; accepted create returns `waiting` + deposit address |
| **Pending / deposit** | `waiting` keeps the leg in flight (no premature local change) |
| **Processing** | `confirming → exchanging → sending` keep the leg `processing` |
| **Completed** | `finished` sets `completed`, settled **exactly once** |
| **Failed** | terminal failure marked `failed` |
| **Expired** | no funds moved → abandoned (`failed`) |
| **Refunded** | provider returned funds → terminal `refunded` (even after completion) |
| **Uncertain / lost** | a lost provider response parks the leg as `uncertain`; never retried, never marked failed |
| **Duplicate** | duplicate `finished` delivery does not double-settle |
| **Delayed / verifying** | `verifying` keeps the leg in flight; never marked failed |
| **Maintenance** | quote rejected, no amount returned |
| **Schema drift** | surfaced as `SCHEMA_DRIFT`, never mis-parsed |
| **Provider error** | surfaced as an error; never an under-quote |
| **Reconciliation** | provider `finished` observed by a later poll completes the leg, idempotent on re-poll |

## 2. Same symbol, cross-network (USDT BEP20 vs TRC20)

The fixture registers `usdtbsc` (network BSC, 18 decimals) and `usdttrc20`
(network TRX, 6 decimals) as **distinct currencies** with the **same symbol**
`USDT`. Asserted:

```
✓ discovery: same symbol, different ticker+network
✓ discovery: same ticker rejected
✓ discovery: same symbol cross-network is allowed (not same currency)
```

`USDT.BEP20 → USDT.TRC20` is therefore a real **cross-chain exchange**, never a
direct transfer. The same rule is enforced in
`scripts/audit/changenow-simulation.ts` for the fee path.

## 3. Fee interaction (no 0.60% bug)

The simulation harness proves:
- the adapter output is the **raw provider amount**;
- our **0.30% swap-partner fee is a separate line**, never folded into the rate;
- a swap is **never** charged the 0.30% gateway fee as well (which would be 0.60%);
- quote expiry is carried through;
- provider errors **invalidate** the quote instead of under-quoting;
- cross-chain (ChangeNOW) vs same-chain (1inch) routing is deterministic.

## 4. Lost-response handling

A lost response is modelled with `PayoutUncertainError` from
`src/lib/payouts/execution.ts`; `isUncertainError(err) === true` and
`isTransientError(err) === false`. The leg is parked `uncertain` — it is **not**
retried (which would double-send) and **not** failed (which would hide a live
order). This mirrors the mass-payout worker behaviour
(`ROUND_2_MASS_PAYOUTS.md`).

## 5. Idempotent settlement

Both harnesses assert that a repeated `finished` (duplicate delivery or a
reconciliation re-poll) settles the leg **once**. The local `settled` counter
stays at 1 across duplicates.

---

## Result

`changenow-simulation.ts`: **45/45**. `changenow-lifecycle.ts`: **44/44**.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
