# Version Control & CI Guide — Round 5

**Date:** 2026-11-29
**Round:** 5 (final technical hardening, dependency security & release safety)
**Scope:** introduce a **local-only** version-control baseline and a reliable
local quality gate, and document the CI that exists — without creating a remote,
pushing anything, or triggering a deploy.

![status](https://img.shields.io/badge/status-IMPLEMENTED-brightgreen)

## 1. What changed

| Item | Before | After |
|---|---|---|
| Repository | none (no `.git`) | `git init` in `cryptopay/`, branch `master`; **public remote added 2026-11-29** (`github.com/shiva3948384-prog/ignispayments`) with CI, `master` branch-protected |
| First commit | — | `49e63d4` — "Round 5 local checkpoint (hardening; no deploy)" |
| Ignore rules | partial | hardened (`.e2e/`, `.open-next/`, `.wrangler/`, keys, dumps, `*.bak`) |
| Deploy workflow trigger | `push: main` + `workflow_dispatch` | **`workflow_dispatch` only**, with typed `DEPLOY` confirmation |
| Local quality gate | `npm test` only | `npm run verify:fast` and `npm run verify` |

No remote repository was added in Round 5, nothing was pushed, and no CI run was triggered.
**Follow-up (2026-11-29):** a **public** remote + CI were added (operator-authorised)
and `master` is **branch-protected** — direct pushes are rejected, changes go
through a PR with the required checks. See
`docs/audit/REMOTE_CI_SETUP_2026-11-29.md`.

## 2. Proof that no secret was staged

Before the first commit the working tree was scanned:

- `git check-ignore` confirms `.env`, `.dev.vars`, `.e2e/e2e.db`, `.open-next`,
  `.wrangler`, `node_modules` are all ignored.
- `git ls-files --others --exclude-standard` (389 files) was scanned for
  literal JWT prefixes (`eyJ…`), real Supabase project hosts
  (`https://<id>.supabase.co`), `service_role` keys, `sk_live_…`, PEM/key/dump
  files: **zero hits.**
- The only files matching a "sensitive-looking" name are safe:
  - `.env.example` — placeholders only, explicitly kept (`!.env.example`);
  - `scripts/push-worker-secrets.mjs` — reads values from the environment, holds
    no literal secret;
  - `src/lib/wallet/mnemonic.ts` — derivation logic, no secret material.

If a future change is about to stage a real secret, the guard test
(`scripts/isolation-test.mjs`) and a manual `git diff --cached` review remain the
two lines of defence.

## 3. Local quality gates

Added to `package.json`:

```jsonc
"verify:fast": "npm run typecheck && npm test && npm run build",
"verify":      "npm run typecheck && npm test && npm run postgres-test && npm run ratelimit-http-test && npm run build && npm run e2e:full"
```

- **`verify:fast`** — the minimum gate before a commit: typecheck, the full unit
  suite (17 files, isolation guard included), and a production build.
- **`verify`** — the full release gate: everything above plus the isolated
  PostgreSQL suite, the HTTP rate-limit suite, and the full browser +
  Lighthouse E2E run.

Both run entirely against synthetic data on loopback ports. Neither deploys.

### Build-stack note

`next build`'s type-check phase crashed with `Maximum call stack size exceeded`
during Round 5. Two root causes were found and fixed:

1. `tsconfig.json`'s `include` pulled in generated `.open-next/**/*.ts` files,
   whose deeply-nested inferred types overflowed the type-checker. Fixed by
   adding `.open-next`, `.wrangler`, `.e2e` and `coverage` to `tsconfig.json`
   `exclude`.
2. The standalone `tsc` incremental cache (`tsconfig.tsbuildinfo`) made the
   Next.js type-check step overflow. Fixed by setting `incremental: false`.

The remaining type graph is still deep enough that a *standalone* `tsc` run can
overflow Node's default stack **non-deterministically** (it passed on some runs
and failed on others). `npm run typecheck` therefore invokes `tsc` with
`--stack-size=8192`, which is deterministic; `npm run build` passes at its own
worker's stack.

## 4. CI that exists (`.github/workflows/`)

### 4.1 `ci.yml` (safe)

- Runs on push/PR; installs, typechecks, tests, builds, and runs
  `wrangler deploy --dry-run` (**build validation only**).
- Uses a **CI service-container Postgres** for `db:push:prod` — despite the name,
  it points at the ephemeral service container, never at production. The name is
  misleading and is called out here; it is not a production credential.
- Never references `CLOUDFLARE_API_TOKEN`.

### 4.2 `deploy-cloudflare.yml` (manual-only)

- Trigger is **`workflow_dispatch` only**. There is no `push` trigger.
- The deploy step is gated on `github.event.inputs.confirm == 'DEPLOY'` **and** a
  present `CLOUDFLARE_API_TOKEN`.
- The build still runs when unconfirmed, so CI stays green; it simply skips the
  upload with a warning.

This removes the automated "push to `main` → production" path — the Round-3
failure mode — permanently.

## 5. Recommended operator workflow

1. Work locally; run `npm run verify:fast` before each commit.
2. Push a **branch** and open a **PR** — `master` is protected (required PR + the
   5 CI checks + branch must be up to date). Direct pushes to `master` are
   rejected.
3. When a release is intended, run `npm run verify` locally.
4. Deploy **only** through the manual `Deploy (Cloudflare Workers)` workflow,
   typing `DEPLOY`, after the release checklist is satisfied
   (`docs/deployment/RELEASE_CHECKLIST.md`).

## 6. Status

| Item | Status |
|---|---|
| Git repository + remote | **IMPLEMENTED** — public remote `github.com/shiva3948384-prog/ignispayments` + CI; `master` branch-protected (2026-11-29) |
| Nothing secret staged/committed | **RESOLVED_AND_VERIFIED** (389 files scanned) |
| Ignore rules | **IMPLEMENTED** (guard-tested) |
| Auto-deploy removed | **RESOLVED_AND_VERIFIED** (manual-only workflow) |
| CI proven non-deploying | **RESOLVED_AND_VERIFIED** (guard-tested) |
| Local `verify` gates | **IMPLEMENTED** |
| Build stack overflow fix | **RESOLVED_AND_VERIFIED** |

---

## Deployment Status

- **Deployed this round?** **NO** — version-control and CI changes are local only.
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (rollback `f82af645-41f5-476e-bcee-948138424199`).
- **Remote/push:** none added; nothing pushed.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.