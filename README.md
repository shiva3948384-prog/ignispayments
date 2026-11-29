# IgnisPayments

**One API. Every coin.**

A custodial crypto payment gateway. Merchants create payments over a single REST
API and buyers pay on a hosted checkout page in the coin they already hold. The
gateway watches the chain, converts and settles every invoice in **USDT-BEP20**,
and pays merchants out — on demand or automatically — to the wallet address they
choose.

- **BTC, ETH, USDT, USDC, BNB, POL, AVAX, TRX, LTC, DOGE, BCH, SOL, TON, DAI, LINK** and more.
- Hosted checkout with QR, wallet payment URIs and live on-chain status.
- On-chain detection + confirmation tracking (keyless public nodes by default).
- Signed webhooks (HMAC-SHA256) with automatic retries.
- Per-chain fund sweeping into merchant-owned addresses (manual or auto).
- Hidden operator console (`/admin`) for gateway-wide totals when enabled.
- **Self-hosted human verification** on sign-up and sign-in — no third-party
  CAPTCHA API. It is branded *Secured by IgnisPayments* and escalates from an
  invisible proof-of-work to an interactive icon challenge when a request looks
  suspicious.

## How it works

```
merchant server ──POST /api/v1/payment──▶ IgnisPayments
                                   │
                         derives a fresh deposit address (HD wallet)
                                   │
buyer ──▶ hosted checkout ──pays──▶ deposit address
                                   │
                        on-chain detection + confirmation
                                   │
              webhook (signed) ──▶ merchant server
                                   │
      gateway converts + credits the merchant balance (USDT)
                                   │
        merchant withdraws ──▶ their own BEP20 payout address
```

Deposit addresses are derived from a single BIP39 mnemonic (`WALLET_MNEMONIC`)
held by the gateway operator. Only public addresses are stored in the database;
the mnemonic never leaves the operator's server.

## Quick start (local dev)

```bash
npm ci
cp .env.example .env       # fill in APP_URL, APP_SECRET, WALLET_MNEMONIC
npm run db:push            # create the local SQLite database
npm run dev                # http://localhost:3000
```

Then open:

- `/` — marketing site
- `/signup` — create a merchant account
- `/dashboard` — API key, payments, wallets, webhooks, sweep destinations
- `/docs` — full REST API reference
- `/admin` — hidden operator console (only when `ADMIN_PASSWORD` is set)

### Create a payment

```bash
curl -X POST http://localhost:3000/api/v1/payment \
  -H "authorization: Bearer igp_live_..." \
  -H "content-type: application/json" \
  -d '{
    "price_amount": 49.99,
    "price_currency": "usd",
    "pay_currency": "USDT.TRC20",
    "order_id": "order-1001",
    "callback_url": "https://example.com/webhook"
  }'
```

The response contains an `invoice_url` — send the buyer there. Check the full
reference at `/docs` (also served live from your deployment).

## Human verification

Sign-up, sign-in and the operator console require a self-hosted CAPTCHA — there
is no third-party service, no external API and no site key. The widget reads
*Secured by IgnisPayments*.

- **Invisible tier.** The browser solves a small SHA-256 proof-of-work
  (`/api/captcha/challenge` → `/api/captcha/verify`). Real visitors only see a
  brief check; it makes automated abuse cost CPU.
- **Interactive tier.** When a request looks automated or abusive — known attack
  tooling, missing browser headers, a burst of requests, or an IP already
  carrying strikes — the visitor must click the matching icon in a 3×3 grid.

Challenges are stateless: the answer is sealed (encrypted then HMAC-signed) with
a key derived from `APP_SECRET`, so any worker instance can verify without a
database write. The final token is short-lived and bound to the client IP and to
its purpose (`signup` / `login` / `admin`). Single-use is enforced per worker
instance (best-effort across the fleet); the hard bound on any replay is the
per-IP rate limit on the auth routes.

Set `CAPTCHA_ENABLED=false` only as an emergency kill switch.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the app (web + in-process watcher) |
| `npm run worker` | Run the chain watcher as a standalone process |
| `npm run build` | Production build (standalone output) |
| `npm run typecheck` | TypeScript, no emit |
| `npm test` | Offline unit tests (env, admin auth, checkout helpers, sweep engine) |
| `npm run webhook-test` | Webhook engine + HMAC test (needs a database) |
| `npm run chain-check` | Live connectivity check for every chain adapter |
| `npm run db:push` | Apply the schema (SQLite dev) |
| `npm run db:push:prod` | Apply the schema to Postgres |

## Deployment

Production uses Postgres and a multi-stage Docker image (Next.js standalone
server + a separate watcher worker). See **[DEPLOY.md](./DEPLOY.md)** for the
Docker Compose stack, bare-metal steps, backups and troubleshooting.

Key production env:

```dotenv
DATABASE_URL=postgresql://user:pass@host:5432/cryptopay
APP_URL=https://pay.example.com
APP_SECRET=<32+ bytes of entropy>
WALLET_MNEMONIC="<your 12/24-word BIP39 seed>"
```

`APP_SECRET` and `WALLET_MNEMONIC` are validated at boot; the app refuses to
start in production if they are missing or malformed.

## Project layout

```
src/
  app/                 Next.js App Router (marketing, dashboard, checkout, docs)
    api/v1/            Public merchant API
    api/pay/[id]/      Public checkout status feed
    pay/[id]/          Hosted checkout page
  lib/
    wallet/            HD derivation (BIP32/44/84, ed25519, TON)
    watcher/           Pluggable chain adapters + tick loop
    sweep/             Per-chain fund sweeping (EVM, UTXO, Tron, Solana, TON)
    chains.ts          Chain metadata + sweep-destination validation
    currencies.ts      Single source of truth for supported coins
    env.ts             Startup configuration validation
    explorer.ts        Block-explorer links
    payment-uri.ts     BIP21 / EIP-681 / Solana Pay / tron / ton URIs
prisma/                Schema (SQLite source of truth; Postgres derived)
scripts/               Tests, workers and ops helpers
```

## Tests

The offline suite is deterministic (no network, no funds):

```bash
npm test            # env config, admin auth, checkout helpers, sweep crypto (117 assertions)
```

`npm run webhook-test` and `npm run watcher-test` additionally require a
database (the watcher test also reaches live chains).

## Security notes

- Never commit `.env`. Back up `WALLET_MNEMONIC` offline — losing it loses funds.
- Webhooks are signed per merchant (`whsec_...`) with HMAC-SHA256.
- Checkout pages are `noindex` and addressed by unguessable ids.
- Production responses carry HSTS and a strict Content-Security-Policy.
