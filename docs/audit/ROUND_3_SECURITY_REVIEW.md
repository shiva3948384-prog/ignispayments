# Round 3 — Security review

## Isolation posture

* All Round 3 work is **isolated development and simulation**.
* No production credential, database, provider or contract was used.
* The PostgreSQL harness connects only to `127.0.0.1:55434`, `persistent: false`,
  and deletes its data directory afterwards.
* The safety guard fails closed (see below).

## Fail-safe environment guard

`src/lib/audit/safetyGuard.ts` → `assertSimulationOnly(env)`:

* `AUDIT_SIMULATION=1` is required.
* `MOCK_PROVIDERS=1` is required.
* `SWAP_ENABLED=true`, `AUTO_PAYOUT_ENABLED=true`,
  `ENABLE_LIVE_WITHDRAWALS=true`, `ENABLE_LIVE_PAYOUTS=true`,
  `ENABLE_LIVE_REFUNDS=true` each block the run.
* A non-loopback `DATABASE_URL` blocks the run.
* `NODE_ENV=production` blocks the run unless an explicit operator label
  (`AUDIT_OPERATOR_APPROVED_PRODUCTION=1`) is set — and live flags still block
  even then.
* Credential presence is a warning, never an approval.

`scripts/audit/safety-config.ts` proves this with **40 assertions**, including
reading the shipped `wrangler.jsonc` (`SWAP_ENABLED=true`,
`AUTO_PAYOUT_ENABLED=true`) and showing an audit run with those flags is
blocked.

## Webhook replay protection (NEW-02)

`src/lib/webhooks/replayProtection.ts`:

* timestamp-bound HMAC **SHA-512** by default; SHA-256 supported only when
  explicitly configured;
* ±300 s freshness window, integer timestamp required;
* constant-time signature comparison;
* payload SHA-256 (64-hex) stored for audit;
* atomic dedupe on `(merchant_id, event_id)`;
* merchant mismatch and unknown merchant are forbidden;
* log redaction removes signatures, API keys, tokens and IP hashes, and
  truncates long strings.

`scripts/audit/webhook-replay.ts` — **41 assertions**. The PostgreSQL harness
adds storage-level replay assertions.

## Credentials and exposed material

| Item | Status | Action |
|---|---|---|
| `ghp_...` token exposed earlier | **UNRESOLVED** | Revoke and rotate; never commit it |
| `SENTRY_AUTH_TOKEN` | absent | Not used; source-map upload skipped |
| Production DB / provider keys | not used | — |
| `gh` CLI | not installed | PR must be created via a manual link |

No secret value is reproduced in any Round 3 document or log.

## Live flags

`wrangler.jsonc` still ships `SWAP_ENABLED=true` and `AUTO_PAYOUT_ENABLED=true`
by design for the gated deploy. The audit guard rejects them for audit runs.
The live entry points remain gated by XR-12/XR-13.

## Open security/legal questions

* **Legal pages `noindex`** — the decision to keep legal pages out of search
  indexing is unanswered (XR-05).
* Independent penetration test (XR-08) and custom auth review (XR-11) remain
  external gates.

## Evidence

* `docs/audit/evidence/round3/test-audit.log` (`webhook-replay.ts` 41,
  `safety-config.ts` 40).
* `docs/audit/evidence/round3/postgres-round3.log` (replay storage, isolation).