# Deployment — Part 1B + Part 3 (inert code) — 2026-11-29

**Purpose:** record the production deploy that shipped the Part 1B (mass payouts +
webhooks) and Part 3 (contracts + cross-chain swap routing) source. Both packages
are **inert**: no route imports them, no queue/Redis/provider key exists, and no
contract is deployed. This deploy changed **no** runtime behaviour.

---

## 1. Summary

| Item | Value |
|---|---|
| Deployed? | **YES** |
| Commit | `b9f26c9f68880eafbb83874c7d2cc800e11943fa` (PR #11 squash) |
| Live Worker version | `6b4404e3-cc7f-49fd-ac18-e6473a5b9f1b` |
| Rollback target | `046d6e57-e9e2-4ecd-b978-74cb78f91a96` |
| Worker startup | 56 ms |
| Upload | 17,093.61 KiB / gzip 3,765.60 KiB |
| Routes | `ignispayments.in`, `www.ignispayments.in` (custom domains) |
| Cron | `*/5 * * * *` |
| DB schema | **unchanged** (no migration applied) |
| Secrets | **unchanged** (no new provider keys) |
| Funds moved | **none** |

---

## 2. Pre-deploy checks (local, on `master` @ `b9f26c9`)

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test` | **20/20** hermetic files |
| `npm run build` | pass |
| `npm run cf:build` | pass |
| `cd contracts/proposed && npm test` | **18 passing** (Hardhat) |
| Part 3 symbols in `.open-next` | **none** (inert) |
| Solidity artifacts in bundle | **none** |

---

## 3. Deploy

- Command: `IGNIS_CONFIRM_DEPLOY=DEPLOY npm run cf:deploy`
- The confirmation guard accepted; build + upload completed.
- Version: **`6b4404e3-cc7f-49fd-ac18-e6473a5b9f1b`**.
- Bindings observed: `ASSETS`, `NEXTJS_ENV=production`, `IGNIS_EDGE=1`,
  `RATE_LIMIT_STORE=db`, `SWAP_ENABLED=true`, `AUTO_PAYOUT_ENABLED=true`.

---

## 4. Post-deploy smoke (live, read-only)

| Probe | Result |
|---|---|
| `GET /api/health` | `200` → `{"status":"ok","db":"up",...}` at `2026-11-29T17:59:03Z` |
| `GET /api/v1/status` | `200` → `{"status":"ok","service":"IgnisPayments","api_version":"1.0","currencies":18}` |
| `GET /` | `200` |
| `GET /pricing` | `200` |
| `wrangler tail` (3 health requests) | `outcome: ok`, `status: 200` |
| Error-tracking log line | `{"event":"error_tracking.enabled","environment":"production"}` |

---

## 5. What was NOT done (honesty)

- **No contract deployed** — `PaymentFeeSplitter` / `BatchPayoutRouter` remain
  unaudited source only.
- **No swap provider called** — no ChangeNOW/1inch key provisioned; no real
  quote or order.
- **No DB migration** — `prisma/proposed/` is still not applied.
- **No live payments, payouts, refunds, sweeps, swaps or settlements.**
- **No review status changed** — XR-12 / XR-13 stay `EXTERNAL_REVIEW_REQUIRED`.
- **Not tested:** authenticated end-to-end flows and any financial operation
  (none was performed). `LIVE_UNVERIFIED` for those.

---

## 6. Rollback

Redeploy `046d6e57-e9e2-4ecd-b978-74cb78f91a96` (previous production) via the
Cloudflare dashboard or `wrangler rollback`. No database rollback is needed —
no schema changed. See `docs/deployment/ROLLBACK_PLAN.md`.

---

## Deployment Status

- **Deployed this round?** **YES** — Part 1B + Part 3 source shipped **inert**.
- **Target:** Cloudflare Worker `cryptopay` → `ignispayments.in` / `www.ignispayments.in`.
- **Live version:** `6b4404e3-cc7f-49fd-ac18-e6473a5b9f1b`.
- **Local vs live:** `master` @ `b9f26c9` matches the deployed build; no Part 3
  symbol is present in the production bundle.
- **Pending production actions:** independent review (XR-12/XR-13), contract
  audit, testnet rehearsal, provider keys, fee policy choice.
- **Rollback pointer:** `docs/deployment/ROLLBACK_PLAN.md` → `046d6e57-...`.