# Deploy to Cloudflare Workers (free, no credit card)

This is the edge deployment path: the website, dashboard and merchant API run on
**Cloudflare Workers** (never sleeps, no card), talking to your existing
**Supabase Postgres** through its REST API. There is no always-on watcher to run:
a payment is re-read on-chain **on demand** — the hosted checkout polls the
deposit address every few seconds while it is open, and the buyer can press
**“check now”** to force an instant re-check.

> ⚠️ **Before you expose this publicly:** rotate the dev `ADMIN_PASSWORD`, set a
> strong `APP_SECRET`, and use your real `WALLET_MNEMONIC`. Changing the mnemonic
> later changes every deposit address, so decide it once and back it up.

---

## What you need

| Thing | Cost | Card? |
|---|---|---|
| Cloudflare account | Free | **No** |
| `*.workers.dev` subdomain | Free (comes with the account) | **No** |
| Supabase project (already created) | Free | No |
| GitHub account (only for optional CI/CD) | Free | No |

No domain purchase is required — Cloudflare gives you
`https://cryptopay.<your-subdomain>.workers.dev` for free.

> If Cloudflare asks for guardian consent / date of birth during signup, complete
> it with a parent/guardian. Do not fake it.

---

## Step 0 — Rotate the dev secrets first

The repo currently has development placeholders. Change them **before** the first
public deploy, in `.env`:

- `APP_SECRET` → 32+ random bytes (e.g. `openssl rand -hex 32`, or any long random string)
- `ADMIN_PASSWORD` → a strong unique password (12+ chars)
- `WALLET_MNEMONIC` → your real BIP39 seed phrase (12/24 words) — **back it up offline**
- `NETWORK` → `mainnet`

Then regenerate `.dev.vars` (used by `wrangler dev`):

```powershell
npm run cf:devvars
```

---

## Step 1 — Create the account

1. Sign up at <https://dash.cloudflare.com/sign-up> (email + password, no card).
2. In **Workers & Pages**, choose a **workers.dev subdomain** (one per account).
   Your app will live at `https://cryptopay.<that-subdomain>.workers.dev`.
3. Find your **Account ID**: it is shown on the right side of the
   **Workers & Pages** overview, or in the dashboard URL.

> We do **not** use `wrangler login` (it opens a browser). We use an API token.

---

## Step 2 — Create an API token (no browser automation)

Dashboard → **My Profile → API Tokens → Create Token → Create Custom Token**:

| Permission group | Level |
|---|---|
| Account → Workers Scripts | Edit |
| Account → Account Settings | Read |

Scope it to your account (or "All accounts"). Create it and copy the token **once**
(it is shown only once).

> Least privilege: avoid the global API key and avoid "All permissions".

---

## Step 3 — Push the Worker's runtime secrets

The Worker reads secrets from its encrypted store, never from `.env`. Push them in
one shot (the script copies only the keys the Worker needs from `.env`):

```powershell
$env:CLOUDFLARE_API_TOKEN = "paste-token-here"
$env:CLOUDFLARE_ACCOUNT_ID = "paste-account-id-here"
npm run cf:secrets
```

That uploads: `APP_URL`, `APP_SECRET`, `ADMIN_PASSWORD`, `WALLET_MNEMONIC`,
`NETWORK`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
(`DATABASE_URL` is intentionally **not** pushed — only the watcher needs it.)

For the very first deploy, `APP_URL` can be the final `workers.dev` URL. If you
don't know it yet, set a placeholder and repeat this step after Step 4.

---

## Step 3b — Install the edge database functions

The Worker talks to Supabase over PostgREST, which cannot do two things the app
needs: an **atomic counter increment** (used to allocate each payment's deposit
index) and **bcrypt password hashing** (the Free plan caps CPU at 10 ms, so a
local KDF would blow the budget). Both are handled by small SQL functions.

Apply them **once** to the Supabase project (idempotent — safe to re-run):

```powershell
$env:SUPABASE_ACCESS_TOKEN = "sbp_..."   # Supabase personal access token
npm run db:edge-functions
```

No token handy? Print the SQL and paste it into the Supabase **SQL editor**:

```powershell
npm run db:edge-functions -- --print
```

The script installs `next_counter`, `cp_hash_password` and `cp_verify_password`,
and revokes them from the `public`/`anon`/`authenticated` roles so they can only
be called by the Worker's `service_role`.

---

## Step 4 — Deploy from this machine

```powershell
$env:CLOUDFLARE_API_TOKEN = "paste-token-here"
$env:CLOUDFLARE_ACCOUNT_ID = "paste-account-id-here"
npm run cf:deploy
```

`cf:deploy` builds the Next.js app, bundles it with OpenNext, and uploads the
Worker. Wrangler prints the live URLs, e.g.:

```
https://cryptopay.<your-subdomain>.workers.dev
ignispayments.in (custom domain)
```

The custom domain comes from the `routes` entry in `wrangler.jsonc`; the zone
must already be active on the same Cloudflare account (Cloudflare creates the
proxied DNS record automatically). Both URLs serve the same Worker.

---

## Step 5 — Verify

The entire app runs on the Worker (Stage 2 complete): landing page, docs,
signup/login, dashboard, payments, hosted checkout, the `/api/v1` merchant API,
sweep destinations and the admin console — all against Supabase over REST, with no
Prisma at runtime.

```powershell
curl.exe https://cryptopay.<your-subdomain>.workers.dev/api/health
```

```json
{ "status": "ok", "db": "up", "latency_ms": 212, ... }
```

Then open the site: `/`, `/docs`, `/login`, `/signup` should render. After signing
up, `/dashboard`, `/dashboard/payments` and a checkout at `/pay/{id}` should all
work.

The edge data layer (`src/lib/db-edge.ts`) implements exactly the subset of the
Prisma client API the web tier uses. Two things are deliberately **not** supported
there, and raise a loud `UnsupportedQueryError` rather than failing silently:

- **relation filters** (e.g. `sweeps: { none: {} }`), and
- **nested writes** (creating a parent and its children in one call).

Both only appear in the on-chain watcher, which runs on Node (Step 7) — so the web
tier never hits them.

Watch live logs and CPU time:

```powershell
npx wrangler tail
```

---

## Step 6 (optional) — CI/CD with GitHub Actions

The repo ships two workflows:

- `.github/workflows/ci.yml` — typecheck, tests, Postgres tests, **and** a
  Cloudflare Worker build + `wrangler deploy --dry-run` (validates the edge bundle
  and its size on every push; needs no secrets).
- `.github/workflows/deploy-cloudflare.yml` — builds and deploys on every push to
  `main` (and on manual "Run workflow").

To enable deploys, add two repository secrets
(**Settings → Secrets and variables → Actions**):

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | the token from Step 2 |
| `CLOUDFLARE_ACCOUNT_ID` | your account ID |

Until the token is added, the deploy workflow still builds the Worker and skips
the deploy step with a warning.

> `git`/`gh` are not installed on the current machine. To use GitHub you need a
> repo: install Git for Windows (or use the GitHub web UI to upload), then
> `git init && git add . && git commit -m "edge deploy pipeline"`.

---

## Step 7 — How payments are detected (no watcher needed)

Nothing has to run 24/7 — and nothing bills you while you sleep. A payment moves
forward when someone is actually looking at it:

- the **hosted checkout** re-reads the deposit address on-chain every ~3 s while
  the buyer has the page open (throttled to one read per payment per 3 s);
- the buyer's **“check now”** button forces an immediate re-check (down to a 1 s
  floor) instead of waiting for the next poll;
- the **merchant dashboard's Payments page** re-reads the newest open invoices
  every time you open it (bounded + throttled), so payments the buyer closed
  their tab on still update.

So: **if a buyer keeps the checkout open until they see “Payment complete”,
detection is automatic and near-instant.** If they pay and close the tab before
that, it is picked up the next time you open your **Payments** dashboard or that
payment's checkout page — no always-on process needed.

### Optional: a catch-up watcher on your own machine ($0)

If you also want brand-new payments detected while nobody has any page open, run
the existing Node watcher on a machine you control:

```bash
npm run worker            # long-lived watcher; set WATCHER_INTERVAL_MS=3000 for 3 s
```

It uses `DATABASE_URL` + `WALLET_MNEMONIC` only, costs nothing, and is real-time
— but only while that machine is on. For a small gateway this is usually
unnecessary; the on-demand model above is enough on its own.

---

## Free-plan reality check

| Limit | Workers Free |
|---|---|
| Requests | 100,000 / day (Error 1027 after that) |
| CPU | **10 ms per request and per cron trigger** |
| Memory | 128 MB |
| Worker size | 10.4 MiB uncompressed / **2.59 MiB gzip** (under limits) |
| Cron triggers | 5 per account |

**Measured CPU on this deployment** (`wrangler tail`, warm samples):

| Route | p50 | p90 | max |
|---|---|---|---|
| `/api/health` (JSON + 1 DB call) | 6 ms | 15 ms | 24 ms |
| `/docs` (HTML server render) | 32 ms | 79 ms | 102 ms |

So JSON API routes sit right around the 10 ms line, while server-rendered
**HTML pages exceed it**. Cloudflare allows occasional overage per isolate
(which is why the live E2E passed), but under sustained traffic the HTML routes
will start returning **Error 1102**. Mitigations, in order of effort:

1. Let Cloudflare serve prerendered pages straight from static assets (skip the
   Worker for `/`, `/docs`, `/login`, `/signup`).
2. Keep heavy pages off the hot path; the checkout status API (`/api/pay/{id}`)
   is the one that gets polled, and it stays near 6–10 ms.
3. Upgrade to Workers Paid ($5/mo) for a 5-minute CPU budget.

So: the site is 24/7 and free, but it is **not** sized for 10k–20k *concurrent*
users. The app is built to shed load with `503` instead of crashing. Upgrade to
Workers Paid ($5/mo) only when you actually need more.

---

## Troubleshooting

- **`Error 1027`** → daily request cap hit; wait for midnight UTC or upgrade.
- **`Error 1102` (exceeded CPU)** → a request did too much work. Password hashing
  and the payment counter are offloaded to Postgres (Step 3b) precisely to stay
  under the 10 ms cap, so a repeat usually means a heavier page or a very large
  table scan — check `wrangler tail`.
- **`Authentication error [code: 10000]`** → missing/invalid `CLOUDFLARE_API_TOKEN`.
- **Dashboard/checkout error referencing the REST layer** → the edge functions
  from Step 3b were not applied; run `npm run db:edge-functions`, then redeploy.
- **`UnsupportedQueryError`** → a query shape the edge layer does not implement
  (see Step 5). Only the Node watcher should ever trigger these.
- **Secrets not found** → run Step 3 again; `wrangler secret list` shows names
  (not values).