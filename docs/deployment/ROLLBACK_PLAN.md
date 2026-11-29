# IgnisPayments — Rollback Plan

Assume any deploy may need to be undone. This plan favours **reversible,
non-destructive** actions.

## 1. Know the current state before deploying
- Record the live Worker version id (shown by `cf:deploy` / Cloudflare
  dashboard) and the git commit being deployed.
- Record current Worker env/cron (`wrangler.jsonc` + dashboard).
- Note any DB schema change in the release (there should be none that is
  destructive).

### 1.1 Version taxonomy (which version is which)

| Label | Meaning | This project (2026-11-29) |
|---|---|---|
| **Current production** | The version currently serving `ignispayments.in` | `6976cdda-32bf-4670-be49-abfad6673149` |
| **Previous production (rollback target)** | Last known-good version before current | `e5bb3b26-d731-4683-a9a3-49fb431c7dd7` |
| **Historical deployed (Round 3)** | A version deployed during a "no-deploy" round (process finding) | recorded; superseded |
| **Local Round 4** | Isolated, never deployed; score 87/100 | local only |
| **Local Round 5** | Isolated, never deployed; this round | local only |
| **Candidate (next release)** | A future version that passes `npm run verify` and the release checklist | not yet built |

A rollback always targets **Previous production** or **Current production** —
never a *local* round (those were never uploaded, so they are not valid rollback
targets).

### 1.2 Compatibility matrix (code ↔ schema ↔ secrets)

| Release | Worker code | DB schema expectation | Secret requirements |
|---|---|---|---|
| Current production | `6976…` | baseline + additive `Session`/`SecurityEvent`/`RateLimit` (Round 3) | existing Worker secrets |
| Previous production | `e5bb…` | same baseline (additive tables are inert to older code) | existing Worker secrets |
| Candidate | local Round 5 | **no new schema**; additive-only if ever added | same secret names; values unchanged |

Because every change since baseline is **additive**, older code runs against a
newer schema (extra empty tables are ignored), so an application rollback does
not require a database rollback. The reverse (newer code against an un-migrated
schema) is what the release checklist guards against.

## 2. Application rollback (fast, preferred)
Cloudflare Workers keep immutable versions. To roll back the code:
1. Open Cloudflare dashboard → Workers & Pages → `cryptopay` → Deployments.
2. Select the last known-good version and **roll back** to it.
   - This restores code + bindings for that version without touching the DB.
3. Confirm `/api/health` returns `status: ok` and `/api/v1/status` returns ok.
4. Run the smoke checks in §5.

CLI alternative (if available in your setup): redeploy the previous build
artifact / `wrangler rollback`. Prefer the dashboard version rollback, which is
explicit and auditable.

## 3. Configuration rollback
- Revert changed env vars / secrets from the values recorded in §1.
- Note: rotating `APP_SECRET` logs everyone out (sessions become invalid) — that
  is intended for compromise, but disruptive otherwise. Rotate with intent.
- Restore `AUTO_PAYOUT_ENABLED` / `SWEEP_ENABLED` / cron only after verifying the
  fix.

## 4. Database rollback (last resort — needs approval)
- **No destructive migration is part of a normal release.** If one was applied,
  a rollback must be planned and reviewed *before* deploy.
- Take a Supabase backup/snapshot before any schema change.
- Restore only with explicit owner approval and a written record.
- Never drop columns/tables during an incident; prefer additive changes and a
  forward fix.

## 5. Post-rollback smoke checks
1. `GET /api/health` → `status: "ok"`, `db: "up"`.
2. `GET /api/v1/status` → `status: "ok"`.
3. Homepage, `/pricing`, `/docs`, `/status` load (200).
4. Sign in with a test account; dashboard loads.
5. Create a payment in staging/simulated mode; checkout renders.
6. Webhook "send test" delivers and signature verifies.
7. Check `WebhookDelivery` backlog is draining.

## 6. Communicate
- If merchants were affected, post a factual status update (no invented ETA).
- Record the incident + rollback in the postmortem and risk register.

## 7. Never
- Never `--force` a schema push to "fix" drift during an incident.
- Never move funds as part of a rollback.
- Never disable tests or the request guard to speed a rollback.

---

## Deployment Status

- **Deployed this round?** **NO** (Round 5) — this is a reference plan; nothing was deployed.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Rollback target (if ever needed):** `e5bb3b26-d731-4683-a9a3-49fb431c7dd7`.
- **Production DB:** not modified.
- **Automatic deploy:** disabled — `.github/workflows/deploy-cloudflare.yml` is
  `workflow_dispatch`-only with a typed `DEPLOY` confirmation.