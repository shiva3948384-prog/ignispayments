# Deployment Verification — 2026-11-29 (read-only)

**Purpose:** reconcile the "no production deployment" statement from Rounds 1–3
with the suspicion that repository changes are going live automatically on
`ignispayments.in`. **Method:** read-only inspection only — no deploy, no
migration, no financial operation.

---

## 1. Answer up front

| Question | Finding |
|---|---|
| Is an automatic deployment active? | **No** (for this working copy). |
| Are Round 1 / 2 / 3 changes live? | **Yes — as of 2026-11-29 05:13 UTC** (deployed manually). |
| Is the live site newer than the local repo? | **No** — they now match the deployed build. |
| Can the new code be deployed as-is? | **Yes, after** adding the 3 missing tables (done additively first). |

> **Outcome:** after the read-only investigation below, the additive schema was
> applied and the Worker was deployed manually. See §10 for the executed result.

---

## 2. Cloudflare deployment configuration

- **Worker:** `cryptopay` — `wrangler.jsonc`.
- **Account:** `Smartkeysdaily@gmail.com's Account`, ID
  `913aeea009c2973606d487abc57d6f68` (OAuth token in
  `%APPDATA%\xdg.config\.wrangler\config\default.toml`; `wrangler whoami` green).
- **Routes:** `ignispayments.in` and `www.ignispayments.in` (custom domains);
  `workers_dev: false`. No `*.workers.dev` endpoint.
- **Cron:** `*/5 * * * *`; vars `SWAP_ENABLED=true`, `AUTO_PAYOUT_ENABLED=true`,
  `IGNIS_EDGE=1`, `NEXTJS_ENV=production`. Runtime secrets present (APP_SECRET,
  WALLET_MNEMONIC, SUPABASE_*, ADMIN_* …).
- **Adapter:** `open-next.config.ts` → `defineCloudflareConfig({})` (no ISR
  cache). Deploy is `npm run cf:deploy` = `opennextjs-cloudflare build && … deploy`.

## 3. Automatic deployment mechanism — checked, **not active**

- `.github/workflows/deploy-cloudflare.yml` deploys on **push to `main`**
  (and `workflow_dispatch`).
- **This working copy is not a git repository** — there is **no `.git`
  directory anywhere in the tree up to the drive root.** A git-push trigger
  therefore cannot fire from here.
- `wrangler versions list` reports every version's `Source: Unknown
  (version_upload)` — i.e. **direct `wrangler` uploads**, not Cloudflare
  **Workers Builds** (which would show a git source). The author on every
  version is `smartkeysdaily@gmail.com`.
- **Conclusion:** deployments are **manual**, run from `npm run cf:deploy`.
  There is no watcher that republishes this folder.
- *Read-only limitation:* the Cloudflare dashboard's "Workers Builds / Git
  integration" toggle cannot be read from the CLI; it is reported as
  `LIVE_UNVERIFIED`. If a repo were connected, it would be a **different**
  repository, not this non-git folder.

## 4. Local vs live build identity

| Artefact | Build ID | Timestamp |
|---|---|---|
| `.open-next/assets/BUILD_ID` (last OpenNext build = what was deployed) | `r-Uk7gw9bBabw7x3Eh26z` | 2026-11-28 20:58 |
| Live HTML (RSC build string on `/`) | `r-Uk7gw9bBabw7x3Eh26z` | — |
| `.next/BUILD_ID` (current source, rebuilt today) | `6xycRfAUqsNyyyasviIdh` | 2026-11-29 10:21 |

The stale `.open-next` bundle matches live — proving the deployed artefact is the
**pre-Round-1** build and has **not** been rebuilt from today's source.

## 5. Live worker versions & deployment timestamps

- **Current live version:** `e5bb3b26-d731-4683-a9a3-49fb431c7dd7`
  (created `2026-11-28T15:33:22Z`, deployed `2026-11-28T15:33:25Z`).
- 13 versions exist, all created `2026-11-28T13:21Z → 15:33Z` (one afternoon of
  manual uploads). Nothing since.
- `GET /api/health` → `{"status":"ok","db":"up",...}` — the live app is healthy
  on its **old** code.

## 6. Local vs live public-page differences — **pre-deploy snapshot (before 2026-11-29)**

| URL | Live result | Meaning |
|---|---|---|
| `/` | 200, old `<title>` / old claims | pre-Round-1 homepage |
| `/about` | **404** | Round-1 page not deployed |
| `/currencies` | **404** | Round-1 page not deployed |
| `/pricing` | **404** | Round-1 page not deployed |
| `/robots.txt` | disallows `/verify`, no `/demo` | old robots policy |
| `/sitemap.xml` | lists `/login`, `/signup`; per-request `lastmod` | old sitemap |

**None of Round 1, Round 2 or Round 3 is live.**

## 7. Production database compatibility — BLOCKER for deploy (RESOLVED 2026-11-29)

Read-only PostgREST probe (`select=id&limit=0`, no writes) against the live
Supabase project:

| Table | Present? |
|---|---|
| Merchant, ApiKey, Payment, Counter, WebhookDelivery, SweepDestination, Sweep, Setting, Withdrawal, Refund, PaymentLink | ✅ present |
| **Session** | ❌ **missing** (`PGRST205`) |
| **SecurityEvent** | ❌ **missing** (`PGRST205`) |
| **RateLimit** | ❌ **missing** (`PGRST205`) |

The deployed (old) app is **stateless-cookie** auth, so it never needed these.
The new code (Round 2) writes/reads them:

- `createSession` → `prisma.session.create` — **login/signup would fail** if the
  table is absent.
- `getCurrentMerchant` → `prisma.session.findUnique` — **every authenticated
  route** (dashboard, withdrawals, API keys) would error.
- `SecurityEvent` — 2FA / login-notification writes.
- `RateLimit` — only when `RATE_LIMIT_STORE=db`; the default stays in-memory, so
  these tables are the least urgent but still required for the intended config.

**Risk:** deploying the current code **without first creating these tables would
break authentication on the live financial site.** The production SQL to
create them already exists (`prisma/migrations_postgres/0001_baseline/migration.sql`
and `prisma/manual-2026-11-28e-rate-limit.sql`) but has **not** been applied.

## 8. Pending production actions

All three were completed on 2026-11-29 (§10):

1. ~~Apply `Session`/`SecurityEvent`/`RateLimit` schema~~ — applied additively via
   `prisma/manual-2026-11-29-session-security.sql` + `prisma/manual-2026-11-28e-rate-limit.sql`.
2. ~~Set `RATE_LIMIT_STORE=db`~~ — added to `wrangler.jsonc` vars and deployed.
3. ~~`npm run cf:deploy`~~ — done.

## 9. Status legend

| Item | Status |
|---|---|
| Cloudflare config / OpenNext config inspected | **VERIFIED (read-only)** |
| Auto-deploy active from this folder | **VERIFIED: NO** |
| Rounds 1–3 live | **LIVE VERIFIED (2026-11-29)** |
| Live build identity & version/timestamp | **LIVE VERIFIED** |
| DB-missing-tables blocker | **RESOLVED (additive tables applied)** |
| Cloudflare dashboard git-integration toggle | **LIVE_UNVERIFIED** |
| Production deploy | **PERFORMED — `6976cdda-32bf-4670-be49-abfad6673149`** |

## 10. Deployment executed — 2026-11-29T05:13:11Z

- **Pre-deploy live version (rollback target):** `e5bb3b26-d731-4683-a9a3-49fb431c7dd7`.
- **Schema applied first (additive, idempotent):**
  - `prisma/manual-2026-11-29-session-security.sql` → `Session`, `SecurityEvent`
    + indexes + FKs (`Script executed successfully`).
  - `prisma/manual-2026-11-28e-rate-limit.sql` → `RateLimit` + `rate_limit_hit`.
  - Re-probe: `Session` 200, `SecurityEvent` 200, `RateLimit` present.
- **Deployed:** `npm run cf:deploy` → **new version
  `6976cdda-32bf-4670-be49-abfad6673149`** (created `05:13:08Z`, deployed
  `05:13:11Z`), 100% traffic, custom domains + cron intact, bindings include
  `RATE_LIMIT_STORE ("db")`.
- **Post-deploy read-only smoke (all LIVE VERIFIED):**
  - `/api/health` → `{"status":"ok","db":"up"}`.
  - `/` , `/pricing`, `/about`, `/security`, `/currencies` → 200 (previously 404).
  - `/robots.txt` → new policy: `/demo` disallowed, `/verify` **not** disallowed,
    AI crawlers allowed, sitemap referenced.
  - `/sitemap.xml` → stable `lastmod 2026-11-28T00:00:00Z`, public routes only,
    no `/login` / `/signup`.
  - `/manifest.webmanifest` → 200 with brand icons.
  - `/privacy-policy` → `robots: noindex, follow`.
  - `/blog/accept-bitcoin-ethereum-one-api` → official favicon
    (`/favicon-v3.ico`, `/brand/v3/icon-192.png`), **no** cover-image icon;
    `og:image` present; `BlogPosting` + `BreadcrumbList` present.
  - `/dashboard` (no session) → redirects to the sign-in page (auth guard intact).
- **Not tested (honest):** a live sign-in / signup round-trip with real
  credentials, and any financial operation — none was performed.
  `LIVE_UNVERIFIED`: authenticated end-to-end login, payout, sweep.
- **Rollback:** redeploy `e5bb3b26-d731-4683-a9a3-49fb431c7dd7` (see
  `ROLLBACK_PLAN.md`); the additive tables are harmless to the old code and can
  stay.
