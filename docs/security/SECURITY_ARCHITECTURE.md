# IgnisPayments — Security Architecture

Internal engineering reference. Describes how the platform actually secures
access, data and funds as implemented in the codebase. Anything marked
`EXTERNAL_REVIEW_REQUIRED` has not been independently verified.

## 1. Trust boundaries
```
browser ──TLS──▶ Cloudflare edge ──▶ Worker (worker.ts request guard) ──▶ route handler
                                                                    │
                                                    Prisma/PostgREST ▶ Postgres (Supabase)
                                                                    │
                                                    outbound fetch ▶ merchant webhook URL
                                                                    │
                                                    RPC ▶ public blockchain nodes
```
- The **edge/worker** is the public trust boundary; `worker.ts` applies a cheap
  pre-filter (attack UA, trap paths, suspicion score) before routing.
- **Postgres** is the system of record, reached over TLS with a service-role key.
- **Outbound** requests (webhooks, RPC, price feeds) are the untrusted-egress
  boundary and are SSRF-checked.

## 2. Authentication
- **Merchants:** email + password. Password hashing uses Postgres `pgcrypto`
  bcrypt on the edge (Workers CPU limit) or WebCrypto PBKDF2 (100k iterations)
  offline — see `src/lib/crypto.ts`.
- **API keys:** single key per account, prefix `igp_live_`, 192-bit random, stored
  only as a SHA-256 hash (+ `keyLast4`) in `src/lib/apikeys.ts`. Looked up by
  `src/lib/api-auth.ts`.
- **Operator:** env-password console gated by `src/lib/admin-auth.ts`; the whole
  `/admin` surface 404s unless `ADMIN_PASSWORD` is set.
- **Human verification:** self-hosted stateless CAPTCHA (`src/lib/captcha.ts`).

## 3. Sessions & cookies
- `cp_session` (merchant), `cp_admin` (operator): HMAC-SHA256-signed payloads
  (`{ id|role, iat }`), `httpOnly`, `SameSite=Lax`, `Secure` in production,
  server-side max-age enforced on decode.
- `cp_signed_in`: non-httpOnly hint used only to choose nav buttons; grants no
  access.
- **No server-side session store** → sessions cannot be revoked before expiry
  (30 days merchant / 8 hours admin). `FIND-SESSION-01`.

## 4. Authorization
- Every `/api/admin/*` route calls `isAdmin()` (verified across 23 call sites).
- Merchant-scoped queries filter by `merchantId`; dashboard pages resolve the
  merchant from the session (`getCurrentMerchant`).
- API routes derive `merchantId` from the authenticated key, never from client
  input.
- **No RBAC beyond merchant/operator.** Single-operator model.

## 5. Cryptography
- HMAC-SHA256 via `@noble/hashes` (no `node:crypto`, Workers-safe).
- Constant-time comparisons (`equalBytes`/`safeEqual`) for signatures, admin
  credentials and API-key hashes.
- Webhook signing: `sha256=<hex>` over the exact raw body.
- **No custom/novel cryptography.**

## 6. Transport & headers (`next.config.mjs`)
- CSP (production): `default-src 'self'`, `object-src 'none'`,
  `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`; `img-src`
  additionally allows `*.supabase.co`. `script-src`/`style-src` include
  `'unsafe-inline'` (required by Next.js bootstrap + inline style props) —
  `FIND-CSP-01`.
- HSTS, `X-Frame-Options: DENY`, `nosniff`, strict Referrer-Policy, locked
  Permissions-Policy, COOP/CORP.

## 7. Input validation & output safety
- `zod` schemas on state-changing API routes.
- Markdown renders to React elements (never raw HTML); link/image schemes
  allowlisted. JSON-LD escapes `<`. Coin SVGs are build-time static.
- No `dangerouslySetInnerHTML` on user input; no `eval`/`Function`.

## 8. Webhook egress safety
- `isAllowedOutboundUrl` blocks non-public/loopback targets and is re-checked on
  every attempt (`src/lib/webhooks.ts`).
- Delivery is at-least-once; consumers must be idempotent.

## 9. Rate limiting & abuse
- Per-API-key 1200/min; per-IP limits on auth routes; strike/escalation store.
- The request guard in `worker.ts` is in-process (per-isolate), so it is looser
  under multi-isolate bursts (`FIND-RATE-01`). API/auth limits and **CAPTCHA
  result-token once-only** use the optional shared counter store
  (`rate_limit_hit`) when `RATE_LIMIT_STORE=db`; without it they fail safe to the
  in-process limiter.

## 10. Secrets management
- Secrets come from env / Worker secrets; `.env`, `.dev.vars`, `*.bak` are
  gitignored. `APP_SECRET` is required in production (fail-fast).
- No secrets in client bundles, logs or public assets (spot-checked).

## 11. Custody (financial) — `EXTERNAL_REVIEW_REQUIRED`
- Custodial model: deposits land in gateway-controlled addresses; balances are
  credited in USDT-BEP20; payouts leave from an operator hot wallet.
- Hot wallet / gas wallet / admin payout addresses are operator-held.
- **Needs independent review:** key management (KMS/HSM), hot/cold policy,
  segregation, withdrawal authorisation, reconciliation. Do not change signing
  configuration without that review.

## 12. Observability
- `console.error`/`console.warn` only; CF `observability` is enabled.
- No structured logs, correlation IDs, metrics or error tracker. `FIND-OBS-01`.
