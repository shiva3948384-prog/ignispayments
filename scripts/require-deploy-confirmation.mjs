#!/usr/bin/env node
/**
 * Deploy confirmation gate (Round 6 — release safety, R-21).
 *
 * `npm run cf:deploy` uploads the Worker to PRODUCTION: the live domains
 * `ignispayments.in` / `www.ignispayments.in`, on `NETWORK=mainnet`, with
 * `AUTO_PAYOUT_ENABLED=true` and a live cron. A production upload must be a
 * deliberate, approved action — never an accidental keystroke.
 *
 * This guard runs first in the `cf:deploy` chain. It exits non-zero (so the
 * `&&` chain stops before any build/upload) unless the operator explicitly sets
 * `IGNIS_CONFIRM_DEPLOY=DEPLOY`.
 *
 * Scope: this only adds friction to the MANUAL / local path. The approved
 * GitHub path does not use it — `deploy-cloudflare.yml` is `workflow_dispatch`
 * only, requires a typed `DEPLOY` confirmation, and calls `wrangler deploy`
 * directly. No check is removed and no automatic deploy is introduced.
 */

const EXPECTED = "DEPLOY";
const provided = process.env.IGNIS_CONFIRM_DEPLOY ?? "";

if (provided === EXPECTED) {
  console.log("[deploy-guard] Confirmation accepted — proceeding to build & deploy.");
  process.exit(0);
}

console.error(
  [
    "",
    "======================================================================",
    " DEPLOY BLOCKED — this uploads to PRODUCTION (ignispayments.in).",
    "======================================================================",
    " The Worker runs on mainnet with real funds, AUTO_PAYOUT_ENABLED=true",
    " and a live cron. A production deploy must be deliberate and approved.",
    "",
    " To proceed you must confirm explicitly:",
    "",
    "   PowerShell:  $env:IGNIS_CONFIRM_DEPLOY = 'DEPLOY'; npm run cf:deploy",
    "   bash:        IGNIS_CONFIRM_DEPLOY=DEPLOY npm run cf:deploy",
    "",
    " Before deploying, complete docs/deployment/RELEASE_CHECKLIST.md and note",
    " the current rollback version (docs/deployment/ROLLBACK_PLAN.md).",
    "======================================================================",
    "",
  ].join("\n"),
);
process.exit(1);
