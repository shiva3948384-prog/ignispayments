# Remote repo + CI setup — 2026-11-29

Operator-ordered attempt to close **R-21** (remote approval gate + branch
protection) and **R-23** (no remote repo / CI). This records exactly what was
done, what is blocked, and by what.

## What was done

- **Remote created:** `github.com/shiva3948384-prog/ignispayments` (created
  **private**, default branch `master`; switched to **public** later the same day
  to enable free-tier branch protection — see §Resolution). Created via the
  GitHub REST API with an operator-supplied classic token.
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

> **Resolved the same day — see §Resolution below.** The operator chose to make
> the repository public, which enables branch protection on the free tier.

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

## Resolution (same day): repo made public → protection enabled

On the operator's explicit decision, the repository was switched to **public**
so GitHub's free-tier branch protection applies (it is not available for a
private repo on the Free plan; Pro was deferred). With the repo public we
enabled:

- a **branch protection rule on `master`**: require a pull request, require the
  CI checks (`Typecheck & unit tests`, `Production build`, `Cloudflare Worker
  build`, `Postgres & webhook engine`, `Docker image`), require branches to be
  up to date, block force-push and deletion, and require conversation
  resolution;
- **admin enforcement** — a direct push to `master` is rejected for everyone,
  including the owner; changes go through a PR;
- GitHub **secret scanning + push protection** (free for public repos).

Before the switch, personal identifiers in docs (Cloudflare account id / login)
were redacted; no real secrets were ever committed (verified: no
`.env`/`.dev.vars`/keys; no token/key/API-key patterns).

Trade-off, recorded honestly: the **source code is now public**. The
zero-commission allowlist email in `src/lib/settlement.ts` is therefore public
source; moving it to configuration is a future, behaviour-preserving change.
Human *approval* of PRs is not required (single operator); add a second reviewer
to require one.

## Verification (REST API + live gate test)

Confirmed after enabling, on 2026-11-29:

- `GET /repos/.../branches/master/protection` returns: `strict=true`; contexts
  `Typecheck & unit tests`, `Production build`, `Cloudflare Worker build`,
  `Postgres & webhook engine`, `Docker image`; `enforce_admins.enabled=true`;
  `required_approving_review_count=0`; `dismiss_stale_reviews=true`;
  `required_conversation_resolution=true`; `required_linear_history=true`;
  `allow_force_pushes=false`; `allow_deletions=false`.
- **Live gate test:** a throwaway commit pushed straight to `master` was
  rejected —
  `GH006: Protected branch update failed for refs/heads/master … Changes must be
  made through a pull request. … 5 of 5 required status checks are expected.`
  (The throwaway commit was then reset locally; `master` was untouched.)
- **Secret scanning + push protection:** enabled (public repo). **Dependabot
  alerts** and **automated security fixes:** enabled. (`secret_scanning_non_provider_patterns`
  and `secret_scanning_validity_checks` stayed `disabled` — not offered for this
  repo/plan.)

## Residual exposure (disclosed)

No credentials, tokens, or keys exist anywhere in history (scanned every blob
across `git rev-list --all`). Two **non-secret identifiers** remain in the
already-pushed history (commits up to and including the redaction commit):

- the Cloudflare **account id** in `docs/` historical files, and
- the operator's **Cloudflare login email** in `docs/REPORTING_CONVENTIONS.md`.

A Cloudflare account id is not a credential (it is not usable for
authentication), so it was not treated as a secret. The working tree (HEAD) has
these redacted; the earlier history retains them. Purging them from history
would require a history rewrite + force-push, which was **not** performed.
Separately, `src/lib/settlement.ts` keeps the zero-commission allowlist email
because it **is** a live business rule (removing it would change behaviour).

## Status

- **R-23:** **resolved** — public remote, CI on every push/PR, required-check
  enforcement on `master`.
- **R-21:** **mitigated (enforced)** — the deploy gate (manual-only + typed
  `DEPLOY` + local `IGNIS_CONFIRM_DEPLOY`) is version-controlled and `master` is
  protected by required CI checks. Human approval not required (single
  operator).
- No score change: the external custody/legal/accounting gates (R-02/R-03/R-04,
  XR-01…XR-11) are untouched.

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
