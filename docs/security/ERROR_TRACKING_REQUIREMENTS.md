# Error Tracking & Observability — Requirements

**Date:** 2026-11-29 (Round 4); updated Round 5; updated 2026-11-29 (D1)
**Status:** logging **IMPLEMENTED**; **error-tracker adapter seam IMPLEMENTED**;
**Sentry-compatible sink IMPLEMENTED, wired, and ACTIVATED** (D1, 2026-11-29) —
Sentry **EU** (`ingest.de.sentry.io`), `ERROR_TRACKING_DSN` set as a Worker
secret, ingest verified (HTTP 200). Dashboards / alert routing (D2) remain
operator-side.

## 1. What already exists

| Capability | Implementation | Evidence |
|---|---|---|
| Structured JSON logs (one object per line) | `src/lib/log.ts` `logEvent()` | `scripts/observability-test.ts` |
| Secret redaction (passwords, tokens, keys, cookies, mnemonics, session ids, recovery codes) | `sanitize()` deep-redacts by key, case-insensitive, arrays included | 15+ assertions, incl. "raw password never appears on any stream" |
| Request correlation ids | inbound `x-request-id` validated (8–128 chars) or minted | `requestIdFrom()` tests |
| Path-only logging (query strings dropped) | `safePath()` | test: `/verify?token=…` → `/verify` |
| IP masking in logs | `maskIpForLog()` → `a.b.x.x` / `2001:db8::...` | tests |
| Request metrics + health | `worker.ts` logs method/path/status/duration; `/api/health` reports DB latency, inflight/waiting, breaker state | health probe log lines |
| Auth/security events | `recordSecurityEvent()` → `SecurityEvent` table (hashed IP, truncated UA, no secrets) | `scripts/auth-test.ts` |
| Rate-limit telemetry | shared-store fallback warns once; decisions are observable via 429 responses | `scripts/observability-test.ts` |
| Never-throwing logger | circular objects are caught | `logEvent never throws` test |
| **Credential/PII redaction coverage (Round 5)** | `REDACT_KEY` extended to `otp`, `one-time`, `seed`, `credential`, `bearer`, `signature`, `csrf`, `captcha`, `cardNumber`, `cvv/cvc`, `iban`, `ssn`, `passport`, `phone`, `dateOfBirth/dob`, `email`, `addressLine/Street` | `scripts/observability-test.ts` (17 new key assertions) |
| **Error-tracker adapter seam (Round 5)** | `src/lib/error-tracker.ts` — `setErrorSink`/`hasErrorSink`/`captureError`; default **no-op**; sanitized, never-throwing | 10 assertions incl. "raw password never reaches the sink" and "captureError never throws even when the sink does" |

## 2. Gap

There is **no external aggregation/alerting backend**. Logs go to
`console.*`, which Cloudflare captures in `wrangler tail` / Logpush, but there is
no error-grouping UI, no alert routing, and no retention policy owned by the
operator.

## 3. Integration requirements (not yet activated)

Any integration must satisfy all of the following before it is enabled:

1. **Explicit operator authorisation** — no paid SaaS is activated without it.
2. **No secret leakage** — the SDK must receive only `sanitize()`-ed fields; a
   DSN/ingest key is a secret and must live in Worker secrets, never the repo.
3. **PII minimisation** — no raw IP, email, wallet address, mnemonic, session
   id, or API key. Use the hashed identifiers already produced.
4. **Data residency** — the operator must choose a region consistent with the
   privacy review (XR-06).
5. **Sampling & cost cap** — e.g. 100% errors, ≤10% of info logs; a hard monthly
   budget alert.
6. **Release tagging** — every event tagged with the Worker version id and
   `request_id` so a report can be tied to a deploy.
7. **Alert routing** — 5xx rate, auth-failure spike, DB breaker open, rate-limit
   store fallback, health-check failure.
8. **Retention** — defined retention window and deletion procedure.
9. **Opt-out/kill switch** — an env flag that disables the SDK without a deploy.

Candidate integrations (operator's choice): Sentry, OpenTelemetry → Grafana
Cloud, Cloudflare Logpush → R2 + query, or Axiom.

### 3.1 Adapter seam (ready, inactive)

`src/lib/error-tracker.ts` provides the plug point so enabling a backend is a
wiring change, not a refactor:

```ts
import { setErrorSink, captureError } from "@/lib/error-tracker";

setErrorSink({
  capture(event) {
    // e.g. Sentry.captureEvent(...)
    // `event.context` is already sanitized; never forward `event.message` raw.
  },
});

captureError(err, { request_id, route: "/api/..." }); // sanitized, never throws
```

The default sink is a **no-op**; nothing is transmitted today. `captureError`
also emits a sanitized `app.error` structured log line, so errors are observable
in `wrangler tail` immediately. Requirement 1 (explicit authorisation) is
unchanged: installing a real sink is the operator's decision and must satisfy
requirements 2–9 above.

### 3.2 Activation wiring (D1 — implemented 2026-11-29)

The sink is now **implemented and wired**, and stays a **no-op until a DSN is
configured**:

- **`SentryHttpSink`** posts sanitized events to a Sentry-compatible Store
  endpoint (`https://<host>/api/<projectId>/store/`, `X-Sentry-Auth`). GlitchTip
  works with the same DSN. Only the scrubbed message/name, the request id, the
  sanitized context, and the environment/release are sent — **no** headers,
  cookies, bodies, or IP addresses.
- **Wired into the Worker entry** (`worker.ts`): unhandled errors, HTTP 5xx
  responses, and guard-bypass events are captured (fire-and-forget via
  `ctx.waitUntil`). The sink is installed from the Worker `env` bindings
  directly, because OpenNext populates `process.env` only *inside* the Next
  handler (so reading `process.env` at the top of a cold request would miss the
  DSN). **Wired into Next's `onRequestError`** for the Node runtime (the edge
  path is skipped there to avoid double-counting).
- **Config (Worker secrets):** `ERROR_TRACKING_DSN` (required to activate);
  `ERROR_TRACKING_ENABLED` (`false`/`0`/`off` = kill switch, no deploy needed);
  `ERROR_TRACKING_ENVIRONMENT`; `ERROR_TRACKING_RELEASE` (e.g. Worker version id
  or git sha).
- **Safety:** never throws; a malformed DSN logs `error_tracking.invalid_dsn` and
  stays no-op; the DSN itself is never logged; message strings are scrubbed
  (emails → `[redacted-email]`, long hex → `[redacted-hex]`, long tokens →
  `[redacted-token]`).
- **Stack traces:** captured as sanitized frames (`function`, `file:line:col`).
  Absolute build paths are reduced to project-relative form (no machine
  home-directory leak) and frame text is scrubbed (emails/hex/tokens). Frames are
  sent as Sentry `exception.stacktrace.frames` (oldest → newest, `in_app` for
  non-`node_modules`). Structured logs carry only `error_at` (top frame) and
  `stack_depth`, never the whole trace.
- **Source maps:** **not yet uploaded**, so frames currently point at bundled
  files. Enabling readable frames needs a Sentry auth token (`SENTRY_AUTH_TOKEN`,
  `project:releases` scope), `SENTRY_ORG`/`SENTRY_PROJECT`, and a `release` value
  shared with events (`ERROR_TRACKING_RELEASE`). Tracked as a follow-up.
- **Tests:** +33 assertions in `scripts/observability-test.ts` (DSN parse, kill
  switch, endpoint + auth header, sanitized payload, stack parsing/sanitisation,
  never-throws). `npm test` = **17/17 files**.

**Activated 2026-11-29:** the Sentry project exists (org `ignispayments`, project
`javascript-nextjs`, **EU** region `ingest.de.sentry.io`) and `ERROR_TRACKING_DSN`
is set as a Worker secret; the sink installs on the live Worker
(`error_tracking.enabled`) and ingest is verified (HTTP 200).

**Still required to consider D1 *fully closed* (operator-side, D2):** configure
the alert routing in requirement 7 (5xx rate, auth-failure spike, DB breaker
open, rate-limit store fallback, health-check failure); define retention + a
budget cap. Code does not and cannot do these.

## 4. What this round verified instead

- Redaction holds under adversarial keys and nested arrays.
- Error-level lines are emitted on the error stream and are valid JSON.
- Correlation ids are trusted only when well-formed.
- The logger never throws, even on circular input.

No external monitoring metrics were generated or fabricated.

---

## Deployment Status

- **Deployed this round?** **NO** (code merged to `master`; not yet deployed).
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (rollback
  `f82af645-41f5-476e-bcee-948138424199`).
- **Pending:** operator DSN (`ERROR_TRACKING_DSN`) + alert/retention config to
  actually activate a backend; until then the sink is a no-op.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.