# Code-fixable risks — 2026-11-29

Follow-up after the legal-content release: take each risk in
`docs/audit/RISK_REGISTER.md`, decide honestly whether it can be closed **in
code** without an external reviewer, an operator window, an upstream fix, or a
new authorisation, and fix only those.

## What was code-fixable: R-06 (CAPTCHA once-only across isolates)

The last code-level residual in R-06 was that a solved CAPTCHA result token was
enforced once-only **per isolate** (an in-process `Map`). Cloudflare runs many
isolates, so a token could in principle be replayed once against each isolate
within its 5-minute lifetime.

**Fix.** `consumeCaptcha` now enforces once-only in two layers:

1. the existing per-isolate `Map` fast path (no I/O); and
2. an atomic **distributed** check through the existing shared counter store —
   `checkRateLimit("captcha-used:<jti>", 1, remainingTtlMs)`. The first isolate
   to record the token wins; any later use sees a count > 1 and is rejected.

The distributed check **fails safe** to the in-process limiter when
`RATE_LIMIT_STORE` is not `db` or the store is unreachable, so behaviour is
never weaker than before. No schema change and no new SQL function: it reuses
`rate_limit_hit`.

### Files

- `src/lib/captcha.ts` — `consumeCaptcha` is now `async`; adds the shared
  once-only check after all other validations pass.
- `src/app/api/auth/login/route.ts`,
  `src/app/api/auth/signup/route.ts`,
  `src/app/api/admin/login/route.ts` — `await consumeCaptcha(...)`.
- `scripts/captcha-test.ts` — `run()` (the offline runner transpiles to
  CommonJS, so top-level `await` is unavailable) plus a **new two-isolate
  assertion**: two concurrent consumes of one token against one shared store
  admit exactly one.

No money-movement, custody, pricing, wallet, payout or settlement code was
touched.

## What is **not** code-fixable (unchanged)

| Risk | Why code cannot close it |
|---|---|
| R-02 legal review | Needs a qualified lawyer (XR-05); pages stay `noindex`. |
| R-03 custody / key management | Independent financial-security review (XR-02 custody, XR-03 keys). |
| R-04 ledger / reconciliation | Independent accounting review (XR-01/XR-04). |
| R-05 dependency advisories | Upstream: `@ton/ton` pins `zod ^3`, Prisma 7 pins `effect@3.20.0`. `npm audit fix` would *downgrade* Prisma — rejected. |
| R-08 / R-22 migration stamp | Requires an approved production maintenance window. |
| R-10 CSP `script-src 'unsafe-inline'` | A nonce/hash policy forces dynamic rendering (loses static/edge caching); documented trade-off, already guarded by a provenance test. |
| R-15 single operator | Operational staffing, not code. |
| R-21 / R-23 remote CI, branch protection, approval gate | **Resolved 2026-11-29:** public remote `github.com/shiva3948384-prog/ignispayments` + live CI (5 jobs); `master` branch-protected (require PR + the 5 checks + up-to-date + conversation resolution + linear history; admin-enforced so direct pushes are rejected; no force-push/delete). Secret scanning + push protection + Dependabot on. Human approval not required (single operator). See `REMOTE_CI_SETUP_2026-11-29.md`. |
| R-25 / D1 / D2 error tracking | **D1 code done** (Sentry-compatible sink + Worker/`onRequestError` wiring, +22 tests); activation still needs the operator's `ERROR_TRACKING_DSN` + dashboard/alert config (D2). |
| R-01/R-11/R-12/R-14/R-17/R-18/R-19/R-20/R-24 | Already mitigated / resolved / controlled. |
| XR-01…XR-11 | External reviews, all still open. |

## Verification

- `npm run typecheck` — pass
- `npm test` — **17/17 files**, offline total **832** (was 831; +1 new
  CAPTCHA two-isolate assertion)
- `npm run captcha-test` — 18/18
- `npm run build` — pass
- `npm run e2e:browser` — **218/218**
- Deployed to production on operator order; live version below.

## Deployment Status

- **Deployed this round?** **YES** — via the gated `cf:deploy` path
  (`IGNIS_CONFIRM_DEPLOY=DEPLOY`) on explicit operator order.
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65`.
- **Previous / rollback version:** `f82af645-41f5-476e-bcee-948138424199`.
- **Live verification:** all public pages + `/login` + `/signup` return 200; the
  CAPTCHA challenge endpoint issues a valid challenge; legal pages keep their
  finalized copy and `noindex`.
- **Production DB / funds:** no migration run; no fund, withdrawal, refund or
  settlement action performed.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.