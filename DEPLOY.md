# Deploying IgnisPayments

IgnisPayments is a self-custodial crypto payment gateway: it derives every deposit
address from **your own** BIP39 mnemonic, watches the chains itself, and lets you
sweep funds into your own wallet. There is no third-party processor involved —
you are the only custodian.

This guide covers the two supported ways to deploy it:

- **Docker Compose** (recommended): Postgres + app + watcher worker.
- **Bare-metal Node** (standalone server behind your own process manager).

---

## 1. Prerequisites

- Docker Engine 24+ with Compose v2 (`docker compose version`), **or**
  Node.js 20.9+ (22+ recommended) for a bare-metal deploy.
- A public HTTPS URL for the gateway (e.g. `https://pay.example.com`).
  TLS is terminated by your reverse proxy / load balancer.
- A funded BIP39 wallet seed. **Back up the mnemonic offline first** — losing it
  loses every deposit address it generated.

---

## 2. Docker Compose (recommended)

```bash
git clone <this repo> cryptopay && cd cryptopay
cp .env.example .env
# edit .env — see "Required environment" below
docker compose up -d --build
```

Compose starts four things:

| Service   | Purpose                                                        |
| --------- | -------------------------------------------------------------- |
| `db`      | Postgres 16 with a persistent `pgdata` volume.                 |
| `migrate` | One-shot: derives the Postgres schema and `prisma db push`.    |
| `app`     | The gateway (dashboard + `/api/v1`). Waits for `migrate`.      |
| `worker`  | The on-chain watcher/sweeper (exactly one instance).           |

Check it came up:

```bash
docker compose ps
curl -fsS http://localhost:3000/api/health   # {"status":"ok",...}
```

### Required environment

Set these in `.env` (Compose reads it automatically):

```dotenv
POSTGRES_PASSWORD=...        # any strong password
APP_URL=https://pay.example.com
APP_SECRET=...               # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
WALLET_MNEMONIC="word1 word2 ... word24"
```

`APP_URL` **must** be the public https URL — it is used for checkout links and
webhook callbacks. `APP_SECRET` and `WALLET_MNEMONIC` are validated at boot; the
app refuses to start in production if they are missing or malformed.

> **Password tip:** keep `POSTGRES_PASSWORD` URL-safe (letters/digits). It is
> interpolated into the `DATABASE_URL` verbatim.

### Why a separate `worker`

The watcher polls every enabled chain on a timer. Running it inside each web
replica would double-scan and double-sweep, so:

- `app` sets `WATCHER_ENABLED=false`;
- `worker` sets `WATCHER_ENABLED=true`.

On a single-host deploy you could instead run everything in one process by
setting `WATCHER_ENABLED=true` on `app` and removing the `worker` service.

---

## 3. Bare-metal / standalone Node

```bash
npm ci
cp .env.example .env        # fill it in
npm run db:push             # local SQLite; for Postgres use `npm run db:push:prod`
npm run build               # prisma generate + next build (emits .next/standalone)
npm run start:prod          # node .next/standalone/server.js
```

The standalone server needs its static assets alongside it. `npm run build`
leaves them at `.next/static` and `public`; if you copy `.next/standalone`
somewhere else, copy those two folders in as well:

```
deploy/
  server.js            <- from .next/standalone/
  .next/               <- from .next/standalone/.next/ (server + node_modules)
    static/            <- from .next/static
  public/              <- from public/
```

Then run `WATCHER_ENABLED=true node server.js` (web + watcher), or run the web
process and a separate

```bash
npm run worker
```

`npm run worker` is safe to run in a bare-metal deploy too; it uses `tsx` and
reads the same `.env`.

### Using Postgres on bare metal

```bash
DATABASE_URL="postgresql://user:pass@host:5432/cryptopay" npm run build:prod
DATABASE_URL="postgresql://user:pass@host:5432/cryptopay" npm run db:push:prod
```

`build:prod` / `db:push:prod` first generate `prisma/schema.postgres.prisma`
(from `prisma/schema.prisma`) and then target it. The generated file is
gitignored — never edit it by hand.

---

## 4. Operating notes

- **Health check:** `GET /api/health` returns `200 {"status":"ok"}` when the
  process is up *and* the database answers, and `503` otherwise. Point your
  load balancer's readiness probe at it.
- **Funds:** deposit addresses are derived on demand; funds stay put until you
  sweep. Configure a sweep destination per chain in
  **Dashboard → Sweep destinations** (or `POST /api/v1/sweep` for a one-off).
  Auto-sweep is opt-in (`SWEEP_ENABLED=true`).
- **Webhooks:** send a test from **Dashboard → Webhooks**. Each merchant has an
  `whsec_...` secret; deliveries are signed with HMAC-SHA256 in the
  `X-IgnisPayments-Signature` header and retried on failure.
- **Operator console:** set `ADMIN_PASSWORD` to enable a hidden `/admin`
  console — totals, settled volume per currency, and every merchant, payment,
  sweep and webhook on the deployment. When `ADMIN_PASSWORD` is unset, `/admin`
  (and `/api/admin/*`) return 404.
- **Backups:**
  - Back up `WALLET_MNEMONIC` **offline** — it is the only way to recover funds.
  - Back up the Postgres volume (`pgdata`) — it holds API keys, payment
    history and webhook state.
- **Reverse proxy:** terminate TLS and forward to `app:3000`. Forward the
  standard `X-Forwarded-*` headers. The app already sends HSTS and a strict CSP
  in production.
- **Updates:** `docker compose build --pull && docker compose up -d`. Run
  `migrate` again if the schema changed (`docker compose run --rm migrate`).

### Staying up under heavy load

The server is built to **degrade gracefully rather than crash**. Every database
query runs behind a bounded gate (`src/lib/db.ts`):

- at most `DB_MAX_INFLIGHT` (default 24) queries run at once;
- up to `DB_MAX_WAITERS` (default 128) more wait briefly;
- beyond that — or after `DB_QUERY_TIMEOUT_MS` (default 8s) — the request gets a
  fast `503` with `Retry-After` instead of piling up until the process runs out
  of memory;
- after a burst of failures a short circuit breaker fails fast for a few seconds
  so a struggling database can recover.

Tune `DB_POOL_MAX` to your database's connection limit (keep it low on a small
managed Postgres — 5–10 is plenty for one instance). The landing, docs, login
and signup pages are **statically prerendered**, so anonymous traffic is served
straight from Node (or the CDN) **without touching the database**; only the
dashboard, `/pay/:id` and `/api/*` are dynamic.

Watch `GET /api/health`: it reports `db_inflight`, `db_waiting`,
`db_max_inflight` and `db_breaker_open`. Point your load balancer at it and
alert if `db_waiting` stays near `db_max_inflight`.

### Cloudflare in front (free CDN + WAF)

1. **DNS:** proxy the domain (orange cloud) to the app origin.
2. **Cache Rule:** cache `GET /` and `GET /docs` when the request has **no**
   `cp_session` cookie (`Cache Everything`, Edge TTL ~5 min). Logged-in users
   bypass the cache, so the personalised nav stays correct.
3. **Cache Rules:** `/coins/*` and `/_next/static/*` → `Cache Everything`, long
   Edge TTL (they are immutable).
4. **WAF rate limiting:** e.g. *100 requests / minute / IP* on `/api/*`
   (login/signup/checkout already have in-app limits as a second layer).
5. **Do not cache** `/dashboard/*`, `/admin/*`, `/pay/*` or any `Set-Cookie`
   response.

With static pages at the edge and bounded database access at the origin, a
single small server absorbs bursty traffic far beyond its raw query rate.

---

## 5. Troubleshooting

| Symptom                                     | Fix                                                              |
| ------------------------------------------- | ---------------------------------------------------------------- |
| App exits with "Invalid environment"        | A required var is missing/invalid — read the logged key name.    |
| `worker` logs "disabled"                    | `WATCHER_ENABLED` is not `true` for that service.                |
| `/api/health` returns 503                   | Postgres unreachable — check `DATABASE_URL` and `docker compose ps`. |
| Checkout link points at localhost           | Wrong `APP_URL`.                                                 |
| Webhooks not delivered                      | Outbound HTTPS blocked, or the merchant endpoint returned non-2xx. |
