# Environment Isolation Report — Round 5 & Round 6

**Date:** 2026-11-29
**Round:** 5 (final technical hardening, dependency security & release safety)
**Scope:** prove that no test, build, E2E run or automation can reach the
production database, production secrets, or a deploy trigger, and add the guards
that make that property **enforced and regression-tested** rather than assumed.

![status](https://img.shields.io/badge/status-RESOLVED__AND__VERIFIED-brightgreen)

## 1. Why this exists

The working folder contains a real `.env` with production values
(`DATABASE_URL` pointing at Supabase, a **mainnet** `WALLET_MNEMONIC`, an
`APP_SECRET`, a Supabase **service-role key**, `APP_URL=https://ignispayments.in`
and an `ADMIN_PASSWORD`). `.env` and `.dev.vars` are gitignored, but gitignoring
a file does not stop a process from loading it. Two concrete risks were open:

1. **Harness drift** — `scripts/e2e-run.mjs` stripped production env keys with a
   private, copy-pasted list. A future edit that forgot a key could let a test
   process inherit the production `DATABASE_URL`.
2. **Automatic deploy** — `.github/workflows/deploy-cloudflare.yml` ran on every
   push to `main` whenever `CLOUDFLARE_API_TOKEN` was set. A push could therefore
   deploy to production with no human gate — the exact failure mode recorded in
   Round 3.

## 2. Controls implemented

### 2.1 Shared isolation helper — `scripts/lib/isolation.mjs`

A single, pure, unit-testable module now owns the isolation logic:

| Export | Purpose |
|---|---|
| `PRODUCTION_ENV_KEYS` | the frozen list of keys no harness may inherit |
| `isFileDatabaseUrl` / `isLocalPostgresUrl` / `isLocalDatabaseUrl` | classify a `DATABASE_URL` |
| `isRemoteDatabaseUrl` | true for anything non-loopback (e.g. Supabase) |
| `stripProductionEnv` | copy env minus every production key |
| `syntheticE2eEnv` | stripped env + explicit synthetic overrides |
| `assertIsolatedDatabase` | **throws** if a harness points at a remote DB |
| `describeEnv` | secret-free summary (`sqlite-file` / `postgres-local` / `postgres-remote`) |

`e2e-run.mjs` now imports this module for both the mock-storage server **and**
the seed subprocess, so a shell that exported `DATABASE_URL` can no longer leak
it into the seed. The rate-limit HTTP harness uses the same module.

### 2.2 Deploy workflow is manual-only

`.github/workflows/deploy-cloudflare.yml` no longer has a `push` trigger. It is
`workflow_dispatch`-only and the deploy step additionally requires a typed
`confirm: DEPLOY`. Namely:

```yaml
on:
  workflow_dispatch:
    inputs:
      confirm: { description: 'Type DEPLOY to confirm…', default: 'do-not-deploy' }
...
- name: Deploy to Cloudflare
  if: ${{ github.event.inputs.confirm == 'DEPLOY' && env.CLOUDFLARE_API_TOKEN != '' }}
```

No push, no schedule, no pull-request trigger can upload a Worker.

### 2.3 The existing CI never deploys

`.github/workflows/ci.yml` still runs `wrangler deploy --dry-run` (build
validation only) and never references `CLOUDFLARE_API_TOKEN`. The isolation test
asserts both facts so a future edit cannot quietly add a real deploy to CI.

### 2.4 Ignore rules cover every secret/artifact class

`.gitignore` now explicitly ignores: `.env*` (except `.env.example`),
`.dev.vars`, `.worker-secrets.json`, `*.pem`/`*.key`/`*.p12`/`*.pfx`/`*.jks`,
`wallet*.json`, `seed*.txt`, `mnemonic*.txt`, `*.bak`, `*.dump`, `*.sqlite*`,
`prisma/dev.db*`, `.e2e/`, `.open-next/`, `.wrangler/` and coverage output.

## 3. The guard test — `scripts/isolation-test.mjs` (59 assertions, Round 6)

Runs offline, prints no secrets, and fails the suite if any of the following
regresses:

- every ignore pattern above is present (and `.env.example` stays tracked);
- the deploy workflow is `workflow_dispatch` and has **no** `push` trigger;
- the deploy step is gated on `confirm == 'DEPLOY'`;
- CI's `wrangler deploy` (if any) is `--dry-run` only and CI never sets the
  Cloudflare token;
- the URL classifiers behave (SQLite file / loopback Postgres = local; Supabase =
  remote; empty = neither);
- `stripProductionEnv` removes every production key and keeps unrelated keys;
- `syntheticE2eEnv` overrides `DATABASE_URL`, omits the production mnemonic and
  disables watcher/sweep/auto-payout;
- `assertIsolatedDatabase` **refuses** a remote URL and **allows** a local one;
- `describeEnv` never includes a URL/secret value;
- harness wiring: `e2e-run.mjs` imports the helper, uses `syntheticE2eEnv`, and
  passes the stripped env to the seed;
- `npm test` never loads `.env` (`node --env-file` absent);
- `next.config.mjs` embeds no secret literal;
- the Postgres harness binds a loopback port and uses an isolated data dir.

`isolation-test.mjs` is registered in `scripts/run-tests.mjs`, so **`npm test`
now fails if isolation breaks.**

## 4. Verified by execution

| Command | Result |
|---|---|
| `node scripts/isolation-test.mjs` | **59/59 passed** (Round 6; 42 in Round 5) |
| `npm test` (17 files) | all pass (isolation file included) |
| `npm run build` | PASS |

## 5. Residual, documented limitations

| Limitation | Assessment |
|---|---|
| `.env` still exists on disk with real values | Required for local `next dev`/`next start`. It is gitignored and now guarded at every automated entry point; it is **not** copied into production (Worker uses encrypted secrets). |
| `assertIsolatedDatabase` is opt-in per harness | **Strengthened in Round 6**: the guard test now asserts that *every* harness that starts an app instance or a database (`e2e-run`, `ratelimit-http-e2e`, `ratelimit-postgres-e2e`, `postgres-integration`) imports the helper **and calls** `assertIsolatedDatabase()`. It is still not a global preload, but a harness that omits it now fails the guard test. |
| Node still loads `.env` for `next start`/`next dev` | That is why E2E builds run with a **stripped, synthetic** environment instead. |
| Ignore rules cannot un-leak a value already committed | The repository is now local-only git (`master`, no remote). The first commit was scanned and is **secret-free**; `.env`/`.dev.vars` were never staged. |

## 6. Status

| Item | Status |
|---|---|
| Shared isolation helper | **IMPLEMENTED** |
| E2E seed receives stripped env | **RESOLVED_AND_VERIFIED** |
| Auto-deploy-on-push removed | **RESOLVED_AND_VERIFIED** |
| CI proven non-deploying | **RESOLVED_AND_VERIFIED** |
| Ignore rules hardened | **IMPLEMENTED** (verified by guard test) |
| Isolation regression guard in `npm test` | **RESOLVED_AND_VERIFIED** (59/59) |
| Production secrets never loaded by tests | **RESOLVED_AND_VERIFIED** (guard + stripped env) |
| Every app/DB harness calls the guard (R6) | **RESOLVED_AND_VERIFIED** (static wiring assertion) |
| No verify/CI step executes a deploy (R6) | **RESOLVED_AND_VERIFIED** |

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — isolation work is local only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not contacted or modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
