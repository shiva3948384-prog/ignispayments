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
  - Account: `913aeea009c2973606d487abc57d6f68` (OAuth: `smartkeysdaily@gmail.com`)
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65`. (Post-Round-6,
  operator-approved deploys on 2026-11-29: legal content → `f82af645-...`, then
  the R-06 CAPTCHA once-only fix → `d1ca9c51-...`.) Previous / **rollback
  target:** `f82af645-41f5-476e-bcee-948138424199` (one step earlier:
  `6976cdda-32bf-4670-be49-abfad6673149`).
- **Local vs live:** **level** with the deployed tip (`d1ca9c51`): the legal
  content and the R-06 CAPTCHA fix are live. (The isolated Round-4/5/6 *reports*
  were never deployed as such; the deployed code is the current `master`.)
- **Automatic deployment:** **not active**. `.github/workflows/deploy-cloudflare.yml`
  is **`workflow_dispatch`-only** with a typed `DEPLOY` confirmation, and
  `npm run cf:deploy` requires `IGNIS_CONFIRM_DEPLOY=DEPLOY`. A **private remote
  now exists** (2026-11-29) and CI runs on every push, but **a push never
  deploys**. See `docs/deployment/VERSION_CONTROL_AND_CI_GUIDE.md` and
  `docs/audit/REMOTE_CI_SETUP_2026-11-29.md`.
- **Production DB:** `Session`, `SecurityEvent`, `RateLimit` were **missing**;
  created additively (`manual-2026-11-29-session-security.sql` +
  `manual-2026-11-28e-rate-limit.sql`). `RATE_LIMIT_STORE=db` enabled.
- **Still pending (not done):**
  - Versioned migrations not registered as applied in a migration table
    (tables exist; `_prisma_migrations` baseline not stamped).
- **Worker env (live):** `NETWORK=mainnet`, `SWAP_ENABLED=true`,
  `AUTO_PAYOUT_ENABLED=true`, `SWEEP_ENABLED=false`, `WATCHER_ENABLED=true`,
  `RATE_LIMIT_STORE=db`, cron `*/5 * * * *`, `IGNIS_EDGE=1`. `SEO_NOINDEX` unset.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
- **Release gate:** `docs/deployment/RELEASE_CHECKLIST.md` (no deploy without approval).
