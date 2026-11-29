# IgnisPayments — Reporting Conventions

Standing rules for how round reports are written. These apply to **every** report
(SEO, security, feature, review) unless the user overrides them.

## R1. Every report ends with a "Deployment Status" block

The last section of any round/final report **must** state the deployment status
explicitly, so it is never ambiguous whether live traffic is affected.

Required fields:

- **Deployed this round?** `NO` / `YES — <version id>`
- **Target:** platform + worker name + account
- **Live version:** the version currently serving production
- **Local vs live:** is the repo ahead of, level with, or behind live?
- **Pending production actions:** anything not yet applied (migrations, RPCs, env)
- **Rollback pointer:** where the rollback steps live

## R2. Status labels are mandatory

Every claimed item is tagged `VERIFIED` · `IMPLEMENTED` · `PARTIAL` ·
`BLOCKED` · `EXTERNAL_REVIEW_REQUIRED`. No unqualified "done".

## R3. No fabricated results

No SEO ranking/traffic/CWV numbers, no security certifications, no invented
business facts. Measured-only, or labelled as `SOURCE_LEVEL_ONLY`.

## R4. Language

Conversation in Hinglish (Roman script). Code, site copy and technical docs stay
in professional English.

---

## Current Deployment Status (snapshot)

> Update this snapshot at the end of each round.

- **Deployed this round (D1 — error tracking activation, 2026-11-29):** **YES —**
  `046d6e57-e9e2-4ecd-b978-74cb78f91a96`. Operator-approved sequence:
  `bbbb49bc-…` (Sentry EU DSN set as a Worker secret), `1721f1c1-…` (cold-start
  fix: install the sink from the Worker `env`), `046d6e57-…` (sanitized stack
  traces). Sentry EU backend **live**, ingest verified; D2 alerts/retention
  pending. No production DB change, no live financial operation.
- **Deployed this round (Round 6 — final technical closure & verification):**
  **NO.** Round 6 is an isolated verification round: no Worker upload, no
  production DB change, no live financial operation. The live version below is
  **unchanged**.
- **Deployed this round (Round 5 — final technical hardening, dependency security & release safety):**
  **NO.** Round 5 is an isolated round: no Worker upload, no production DB change,
  no live financial operation. The live version below is **unchanged**.
- **Deployed this round (Round 4 — final quality/security/performance verification):**
  **NO.** Round 4 is an isolated round: no Worker upload, no production DB change,
  no live financial operation. The live version below is **unchanged**.
- **Deployed this round (Round 3 — SEO + 2026-11-29 corrections):** **YES —**
  version `6976cdda-32bf-4670-be49-abfad6673149` (2026-11-29T05:13:11Z), after an
  additive production schema step. *(This deploy happened despite the standing
  "no deploy" restriction and is recorded as a process failure in
  `docs/audit/ROUND_4_FINAL_REPORT.md`.)*
- **Target:** Cloudflare Workers via OpenNext — `npm run cf:deploy`
  - Worker: `cryptopay`
  - Account: `913aee…` (Cloudflare login: *redacted*)
- **Live version:** `046d6e57-e9e2-4ecd-b978-74cb78f91a96`. (Operator-approved
  deploys on 2026-11-29: legal content → `f82af645-...`, R-06 CAPTCHA fix →
  `d1ca9c51-...`, D1 activation → `bbbb49bc-...`, cold-start fix →
  `1721f1c1-...`, stack traces → `046d6e57-...`.) Previous / **rollback
  target:** `1721f1c1-4a84-4a93-9674-fdee28cf04fb` (pre-D1:
  `d1ca9c51-dc8a-40d1-97db-e047b3666c65`; older: `f82af645-...`).
- **Local vs live:** **level** with the deployed tip (`046d6e57`): `master`
  = `56209d9`, deployed. (The isolated Round-4/5/6 *reports* were never deployed
  as such; the deployed code is the current `master`.)
- **Automatic deployment:** **not active**. `.github/workflows/deploy-cloudflare.yml`
  is **`workflow_dispatch`-only** with a typed `DEPLOY` confirmation, and
  `npm run cf:deploy` requires `IGNIS_CONFIRM_DEPLOY=DEPLOY`. A **public remote
  now exists** (2026-11-29) and CI runs on every push, but **a push never
  deploys**. See `docs/deployment/VERSION_CONTROL_AND_CI_GUIDE.md` and
  `docs/audit/REMOTE_CI_SETUP_2026-11-29.md`.
- **Production DB:** `Session`, `SecurityEvent`, `RateLimit` were **missing**;
  created additively (`manual-2026-11-29-session-security.sql` +
  `manual-2026-11-28e-rate-limit.sql`). `RATE_LIMIT_STORE=db` enabled.
- **Still pending (not done):**
  - Versioned migrations not registered as applied in a migration table
    (tables exist; `_prisma_migrations` baseline not stamped).
  - D2: Sentry alert routing (5xx rate, auth-failure spike, DB breaker,
    rate-limit fallback, health) + retention/budget cap.
  - Sentry **source maps** not uploaded (needs `SENTRY_AUTH_TOKEN` + a shared
    `ERROR_TRACKING_RELEASE`), so stack frames point at bundled files.
- **Worker env (live):** `NETWORK=mainnet`, `SWAP_ENABLED=true`,
  `AUTO_PAYOUT_ENABLED=true`, `SWEEP_ENABLED=false`, `WATCHER_ENABLED=true`,
  `RATE_LIMIT_STORE=db`, cron `*/5 * * * *`, `IGNIS_EDGE=1`,
  `ERROR_TRACKING_ENVIRONMENT=production`. `ERROR_TRACKING_DSN` is a Worker
  **secret** (set; value not recorded). `SEO_NOINDEX` unset.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
- **Release gate:** `docs/deployment/RELEASE_CHECKLIST.md` (no deploy without approval).
