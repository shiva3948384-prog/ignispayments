# Rate Limiting — HTTP → Real PostgreSQL End-to-End Report (Round 6)

**Date:** 2026-11-29
**Round:** 6 (final technical closure & verification)
**Task:** prove the distributed rate limiter works **end to end**: a real Next
server instance, its HTTP route, the real `rate_limit_hit` SQL function, and a
real PostgreSQL engine — instead of the in-memory PostgREST double used in
Round 5.

![status](https://img.shields.io/badge/status-RESOLVED__AND__VERIFIED-brightgreen)

**Result: 24 / 24 checks passed, 0 failed.**

- Harness: `scripts/ratelimit-postgres-e2e.mjs`
- Command: `npm run ratelimit-pg-test`
- Artifact: `.e2e/round6-*` logs; the harness writes nothing to production.

## 1. The gap this closes

Round 5 shipped two proofs that met in the middle:

| Proof | What it covered | What it missed |
|---|---|---|
| `postgres-integration.mjs` | the real `rate_limit_hit` SQL on a real cluster | the app + HTTP layer |
| `ratelimit-http-e2e.mjs` | two real app instances over HTTP | a **mock** store double (not real SQL) |

Neither connected **HTTP → real SQL**. Round 6 adds `ratelimit-postgres-e2e.mjs`,
which wires both halves together.

## 2. Topology

```
Next instance A (:3111) ─┐
                         ├─ HTTP POST /rest/v1/rpc/rate_limit_hit ─► PostgREST shim (:54398) ─► real PostgreSQL (:55433)
Next instance B (:3112) ─┘                                             (executes the real SQL)      embedded-postgres
```

- **PostgreSQL:** throw-away `embedded-postgres` cluster on `127.0.0.1:55433`,
  data dir `.e2e/pgdata-rl`, database `ignis_rl`, synthetic only.
- **Baseline + RPC:** the checked-in `prisma/migrations_postgres/0001_baseline`
  and `prisma/manual-2026-11-28e-rate-limit.sql` are applied, so the real
  `rate_limit_hit(p_key, p_window_ms, p_now)` function is exercised.
- **Shim:** a thin HTTP server that speaks the exact PostgREST RPC protocol the
  app builds (`${SUPABASE_URL}/rest/v1/rpc/<fn>`) and runs
  `select * from rate_limit_hit($1,$2,$3)` through a `pg` pool (max 10) — i.e.
  **real SQL, real concurrency**. Control endpoints drive
  `reset`/`state`/`fail`/`recover`/`expire`.
- **App instances:** two real `next start` processes with
  `RATE_LIMIT_STORE=db`, `SUPABASE_URL` pointing at the shim, an isolated
  synthetic SQLite app DB, and the BIP-39 public test vector as mnemonic. Each
  instance calls `assertIsolatedDatabase()` before it starts (Round 6 wiring).

## 3. What is proven (24 checks)

| # | Area | Assertion |
|---|---|---|
| 1 | engine | connected to isolated PostgreSQL |
| 2 | engine | the store backend reports a real PostgreSQL `version()` |
| 3 | schema | baseline migration applied (`RateLimit` table exists) |
| 4 | RPC | `rate_limit_hit` function installed |
| 5–6 | RPC | direct SQL: first hit counts 1, second counts 2 |
| 7 | normal | an invalid-token verify is **not** throttled (400, not 429) |
| 8 | limit | first 20 verify requests allowed (`/api/auth/verify` = 20/60 s) |
| 9 | limit | the 21st request returns 429 |
| 10 | limit | the 429 carries a numeric `Retry-After` |
| 11 | limit | `Retry-After` is within the 60 s window |
| 12 | store | PostgreSQL actually stored the counter (`verify:<ip>` row) |
| 13 | isolation | a different IP is unaffected by another IP's block |
| 14–15 | multi-instance | 10 + 10 across instances = 20 allowed; the 21st blocked |
| 16–17 | concurrency | exactly 20 of 45 concurrent requests allowed / 25 blocked |
| 18–19 | fail-safe | store down → per-process limit still enforced (20 of 22; overflow 429) |
| 20 | fail-safe | the fallback is not cluster-wide (documented limitation) |
| 21 | recovery | shared limit enforced again after the store returns |
| 22 | expiry | client is blocked before the window expires |
| 23 | expiry | the fixed-window row is expired in PostgreSQL |
| 24 | expiry | after expiry the client is allowed again |

## 4. Notable findings

- **Atomicity holds under real concurrency.** 45 simultaneous HTTP requests
  through the shim's `pg` pool produced exactly 20 allowed / 25 blocked — the
  `INSERT … ON CONFLICT … DO UPDATE … RETURNING` function is race-free.
- **Fail-safe never opens the limit.** When the store returns HTTP 500 (injected),
  the app logs once and falls back to the in-process limiter, which still denies
  the overflow. The fallback is **per-instance**, so a second instance is not
  blocked by the first's local counter — this is documented, and it never makes
  the effective limit *looser* than the local limit.
- **Window expiry works through the real store.** Instead of sleeping 61 s, the
  harness advances the row's `resetAt` in PostgreSQL and re-checks, keeping the
  suite fast and deterministic.

## 5. Isolation

The harness never contacts Supabase or the production database; it uses loopback
ports only, a throw-away cluster, the public BIP-39 test mnemonic, and synthetic
data. It calls `assertIsolatedDatabase()` and is asserted (by
`scripts/isolation-test.mjs`) to keep doing so. No payment, withdrawal, refund,
swap, sweep or settlement is executed.

## 6. Status

| Item | Status |
|---|---|
| HTTP → real-PostgreSQL limiter path | **RESOLVED_AND_VERIFIED** (24/24) |
| Cross-instance shared limit on real SQL | **RESOLVED_AND_VERIFIED** |
| Exact concurrency accounting | **RESOLVED_AND_VERIFIED** |
| Fail-safe + recovery | **RESOLVED_AND_VERIFIED** |
| Window expiry on the real store | **RESOLVED_AND_VERIFIED** |
| Production RPC applied | **BLOCKED** — `manual-2026-11-28e-rate-limit.sql` is operator-applied; repo-only here |

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — ran against a local throw-away cluster.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not contacted or modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
