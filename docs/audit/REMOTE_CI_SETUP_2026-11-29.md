# Remote repo + CI setup — 2026-11-29

Operator-ordered attempt to close **R-21** (remote approval gate + branch
protection) and **R-23** (no remote repo / CI). This records exactly what was
done, what is blocked, and by what.

## What was done

- **Private remote created:** `github.com/shiva3948384-prog/ignispayments`
  (visibility **private**, default branch `master`). Created via the GitHub REST
  API with an operator-supplied classic token.
- **Initial push done** with the operator's explicit authorisation (this repo
  had *no* remote and a standing "no push" rule). Branch `master` now tracks
  `origin/master`.
- **Secret safety verified before *and* after push:**
  - `.env` and `.dev.vars` are gitignored (`.gitignore:25`, `.gitignore:29`);
  - `git ls-files` shows only `.env.example` (no real secrets, no `*.pem`/`*.key`);
  - the pushed GitHub tree (541 files) contains no `.env`, `.dev.vars`, key, or
    `.e2e/`/`.open-next`/`.wrangler` paths.
- **CI is live.** `.github/workflows/ci.yml` now runs on every push and PR:
  - `Typecheck & unit tests` (`npm ci` → `prisma generate` → `npm run typecheck`
    → `npm test` → Postgres schema validate)
  - `Production build`, `Cloudflare Worker build`, `Postgres & webhook engine`,
    `Docker image`.
  The deploy workflow (`deploy-cloudflare.yml`) stays **`workflow_dispatch`-only**
  with a typed `DEPLOY` confirmation, and `npm run cf:deploy` keeps its local
  `IGNIS_CONFIRM_DEPLOY=DEPLOY` gate — so no push can ever deploy.

## First CI run found a real flaky test (fixed)

The first run (commit `16decbb`) failed in `scripts/sweep-test.ts`:
**`ton: transfer BOC is deterministic`**. Root cause: `buildTonTransfer` does
not pass `validUntil`, so `@ton/ton` defaults the message `valid_until` to
`floor(Date.now()/1000)+60` — a wall-clock value. The test built the BOC twice
and compared them; locally both calls landed in the same second (passed by
luck), but on the slower CI runner they straddled a second boundary. The
production default is correct; the **test was under-specified**. Fixed by
pinning `validUntil` in the test (commit `a6f5e78`), which is what "same inputs"
should have meant. No production code changed.

## Blocker: branch protection needs GitHub Pro on a private repo

Attempting to enable protection on `master` returned **HTTP 403**:

```
{"message":"Upgrade to GitHub Pro or make this repository public to enable this feature."}
```

Both the classic branch-protection API and the newer **rulesets** API return the
same message. The account is on the **GitHub Free** plan. On Free, branch
protection / repository rulesets are **only** available for *public* repos. The
operator explicitly asked to keep this repo **private**, so a server-side
"require PR + require passing checks" gate cannot be enabled as-is.

### Remediation options (operator decision)

1. **Upgrade to GitHub Pro** (~$4/month) → enable branch protection / a ruleset
   on `master`: require a PR, require the CI checks, require branches up to date,
   block force-push/deletes. Closest to the original goal.
2. **Make the repo public** → protection is free, but the source becomes public
   (operator declined).
3. **Accept the current, free controls** and leave `enforce` off:
   - deploy is already manual-only with a typed confirmation (workflow) **and** a
     local gate (`IGNIS_CONFIRM_DEPLOY`), so a push can never deploy;
   - CI runs on every push/PR and its result is visible, but a red run does **not
     block** a direct push to `master`.

## Status

- **R-23:** substantially improved (remote + CI exist). Residual: no
  required-check *enforcement*.
- **R-21:** the *deploy* gate is in place and version-controlled; the
  *branch-protection* half is **blocked on the GitHub plan**. Still
  `PARTIALLY_RESOLVED`.
- No score change: nothing here removes an external/custody/legal gate.

## Security note

The operator pasted a GitHub classic PAT into chat to authorise this setup. That
token is now exposed in the conversation/logs. **Rotate or revoke it immediately
at `github.com/settings/tokens`**, and prefer a *fine-grained* token scoped to
this one repository for any future automation. The token was never written to a
file, commit, or git config, and the local git config was verified to contain no
token/extraheader.

## Deployment Status

- **Deployed this round?** **NO** — repository/CI setup only; no Worker upload.
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (unchanged).
- **Production DB / funds:** untouched.
- **Git:** pushed to the new private remote (`master` @ `a6f5e78`).
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
