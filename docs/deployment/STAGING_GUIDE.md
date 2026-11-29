# IgnisPayments — Staging Guide

How to validate a change **without** touching production funds or data.
This document does **not** authorize a production deploy; see the release
checklist for that.

## 1. Principles
- Never point a test run at production wallets or the production database.
- Fund tests are **simulated** only. No live financial operation is part of
  staging validation.
- Prefer the offline suite first; only reach for a remote environment when the
  change genuinely needs one.

## 2. Local (hermetic) validation — always first
```bash
npx tsc --noEmit          # type safety
npm test                  # 11 offline test files: no network, no DB, no funds
npm run build             # production build (prerender + route map)
```
All three must pass before staging. The default suite is deterministic and safe
in CI.

## 3. Local app with a disposable database
```bash
# .env (DO NOT use production secrets)
DATABASE_URL="file:./prisma/dev.db"
APP_SECRET="dev-only-not-a-real-secret"
ADMIN_PASSWORD="dev-only"
WEBHOOK_TEST_ALLOW_PRIVATE=true   # lets localhost webhooks work in dev
npm run db:push                   # SQLite schema (source of truth)
npm run dev                       # http://localhost:3000
```
- Sign up a throwaway merchant, create a payment, open the checkout.
- Point a webhook at a local listener (e.g. a tiny HTTP server) and use the
  dashboard "send test webhook" button.
- **Do not** configure real chain RPC keys or real wallets here.

## 4. Isolated staging (remote) — only when required
A staging target must be fully separate from production:
- Separate Worker (e.g. `cryptopay-staging`) and separate **Supabase project**.
- `NETWORK=testnet` and testnet RPC endpoints.
- **Funds:** simulated values in the staging DB only. If a testnet faucet is
  used, treat those coins as worthless and never mix keys with mainnet.
- Separate `APP_SECRET`, `ADMIN_PASSWORD`, `WALLET_MNEMONIC` (throwaway).
- `AUTO_PAYOUT_ENABLED=false`, `SWEEP_ENABLED=false` in staging.

Build/preview locally against the staging config:
```bash
npm run cf:preview        # opennextjs-cloudflare build && preview
```

## 5. What to verify in staging
| Area | Check |
|---|---|
| Auth | signup → verify → login → logout; wrong password rejected; rate limit trips |
| API | create payment with a staging key; status transitions; error codes |
| Checkout | QR renders; select coin; live status polls; cancel path |
| Webhooks | signature verifies; retry backoff; delivery history visible |
| Dashboard | balance, withdrawals (validate address/minimum), refunds, tolerance |
| Status page | shows real probe results, never invented uptime |
| Public pages | all 20 routes load, unique titles, responsive |

## 6. Do not do in staging
- Do not run `cf:deploy` against the production Worker.
- Do not use production RPC/DB credentials.
- Do not import real customer data.
- Do not "fix" a failing test by disabling it.

## 7. Cleanup
- Destroy the staging DB and rotate throwaway secrets after validation.
- Remove any testnet keys you created.