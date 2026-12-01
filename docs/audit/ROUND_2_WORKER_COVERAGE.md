# Round 2 — Worker Coverage (F-18, F-20)

File: `worker.ts` (Cloudflare Worker entry point). This document records the two
worker findings Round 1 raised, what Round 2 changed, and what is still open.

---

## 1. F-18 — the header was wrong and dangerous (fixed)

Round 1's header described the `scheduled` handler as a "lightweight heartbeat"
and claimed the on-chain sweep did **not** run there. That was false. The cron
handler actually invokes, per run:

| Step | Function | Effect |
|---|---|---|
| Edge heartbeat | `restPing` / `recordCronRun` | reachability only |
| Webhook retries | `processDueDeliveries` | retries merchant webhooks |
| Consolidation/sweep | `runConsolidationTick` | **moves** confirmed USDT-BEP20 deposits to the operator address |
| Convert/swap | `runSwapTick` | **converts** non-settlement deposits |
| Auto-payout | `runPayoutTick` | **pays** merchants when `AUTO_PAYOUT_ENABLED=true` |
| Operator forward | `forwardOperatorProfit` | **moves** operator share to the payout address |

The comment now states this plainly and adds an explicit block: **LIVE FINANCIAL
EXECUTION IS BLOCKED; do not read this comment as approval to enable the flags.**
The change is documentation only — no execution behaviour changed.

Why it matters: a reader who believed "only a heartbeat" would under-estimate the
blast radius of a worker deploy and could enable cron-driven money movement
without a money-path review. The corrected header closes that trap.

## 2. F-20 — `@ts-nocheck` removed (fixed)

Round 1: `worker.ts` carried a file-wide `// @ts-nocheck`. The file is inside the
`tsconfig` `include` glob (`**/*.ts`) and **not** in `exclude`, so the exemption
was the only thing hiding it from `tsc`.

Round 2 removed it and typed only what the entry point touches:

```ts
type WorkerEnv = Record<string, string | undefined>;
interface WorkerContext { waitUntil(promise: Promise<unknown>): void; passThroughOnException?(): void; }
interface ScheduledEvent { readonly scheduledTime: number; readonly cron: string; noRetry?(): void; }
function errorMessage(err: unknown): string { return err instanceof Error ? err.message : String(err); }
```

`err?.message ?? String(err)` was normalised to `errorMessage(err)` so the
unknown-error narrowing is honest. The `@ts-nocheck` line is gone entirely.

**Verification:** `npm run typecheck` → **exit 0, 0 errors**, both **with**
`.open-next/` present and **without** it (a clean-checkout / CI simulation). The
guard and cron paths are type-checked.

**CI note (first push failed, fixed):** removing the file-wide `@ts-nocheck`
exposed the two imports of the **generated** `./.open-next/worker.js` (which only
exists after `cf:build` / `cf:typegen`). Locally the file was present so `tsc`
passed; in a clean CI checkout it does not exist, so `tsc` failed with
`TS2307: Cannot find module './.open-next/worker.js'`. The fix keeps the file
type-checked and scopes a single `// @ts-ignore` to **each** of those two
statements (the default import and the Durable-Object re-export). Everything else
in `worker.ts` still fails the build on a real type error.

Do **not** reintroduce a file-wide exemption here. If a future generated import
needs help, add a narrow per-line suppression on that import only — never a
`@ts-nocheck` at the top of the file.

## 3. Worker concurrency is still a live risk

Within one cron invocation the steps are awaited sequentially, so they do not
race **each other**. But a user-triggered `payWithdrawalNow` (HTTP) can run
**concurrently** with the cron's `runPayoutTick` / `forwardOperatorProfit` — the
exact F-06…F-08 race (`ROUND_2_CONCURRENCY_RACES.md`). A cron retry after a
timeout has the same effect. F-20 (type-check) is fixed; the race is not, and is
gated behind payout execution being off.

## 4. Worker-adjacent tests (offline)

| Test | Result |
|---|---|
| `scripts/sweep-test.ts` | 54 passed (in `npm test`) |
| `scripts/autopayout-test.ts` | 11 passed (in `npm test`) |
| `mass-payouts-http` worker-race block | executor called once; duplicate after broadcast is a no-op; attempts incremented once |

The edge worker itself cannot be integration-tested without a wrangler/miniflare
runtime and a live DB; that is **NOT RUN** here.

## 5. Remaining worker gaps

| # | Gap | Severity |
|---|---|---|
| W-1 | Worker still carries broad untyped imports (only the local helpers are typed) | Low (mitigated by typecheck) |
| W-2 | The live payout path the cron calls does not use claim-first (F-06/F-07/F-08) | Critical (gated) |
| W-3 | No miniflare/wrangler integration test for the cron handler | Medium |

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
