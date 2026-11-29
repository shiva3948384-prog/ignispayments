# IgnisPayments — Threat Model

Internal engineering reference. Scope: the public website, merchant API, checkout,
merchant dashboard, operator console, webhook egress, and the chain-watcher /
settlement pipeline. This is a STRIDE-style working model, not a certification.

Legend: **Mitigated** (control in code, verified) · **Partial** (control exists
with a known bound) · **External** (needs infra/vendor or human review).

## 1. Assets
- Merchant accounts and credentials (password hashes, sessions).
- API keys (stored only as SHA-256 hash + last 4).
- Webhook signing secrets (`whsec_…`).
- Invoice + transaction records (amounts, addresses, txids).
- **Custodial funds** in operator hot / gas / admin wallets.
- Operator console access (`ADMIN_PASSWORD`).

## 2. Actors
- Anonymous internet (scanners, bots).
- Malicious buyer (checkout surface, payment-URI tampering).
- Malicious or compromised merchant (own account, webhook URL, refund/withdraw).
- Insider/operator error.
- Third-party providers (Supabase, RPC nodes, Brevo mail, Cloudflare).

## 3. Threats and controls

| ID | Threat (STRIDE) | Surface | Control | Status |
|---|---|---|---|---|
| T-01 | Spoofing: credential stuffing on login | `/login`, `/api/auth/login` | Per-IP rate limit + strikes + self-hosted CAPTCHA + constant-time checks | Mitigated |
| T-02 | Spoofing: stolen session cookie replay | cookies | httpOnly, SameSite=Lax, Secure in prod, server-checked max-age | **Partial** — no server-side revocation (FIND-SESSION-01) |
| T-03 | Spoofing: forged API key | `/api/v1/*` | 192-bit random key, SHA-256 lookup, constant-time compare, per-key rate limit | Mitigated |
| T-04 | Tampering: forge webhook IPN to merchant | outbound | HMAC-SHA256 over raw body, `sha256=` header, constant-time verify | Mitigated |
| T-05 | Tampering: mutate another merchant's data | `/api/dashboard/*`, `/api/v1/*` | `merchantId` derived from session/key, never client input; scoped queries | Mitigated |
| T-06 | Repudiation: deny a payout/refund | settlement | On-chain txid recorded; refund lifecycle persisted | **Partial** — no immutable double-entry journal (FIND-LEDGER-01) |
| T-07 | Information disclosure: secrets in client | bundles/logs | Server-only env; no secret in `NEXT_PUBLIC_*`; tokens hashed | Mitigated |
| T-08 | Information disclosure: DB via forged admin | `/api/admin/*` | Every route calls `isAdmin()`; 404 unless `ADMIN_PASSWORD` set | Mitigated |
| T-09 | DoS: request flood | all routes | Edge request guard, per-key/per-IP limits, semaphore + circuit breaker, time-boxed DB | **Partial** — per-isolate limits (FIND-RATE-01) |
| T-10 | SSRF via webhook URL | webhook egress | `isAllowedOutboundUrl` blocks loopback/private/metadata, re-checked per attempt | Mitigated (no DNS-rebind resolution — front with egress proxy) |
| T-11 | XSS via blog/markdown/user text | blog, checkout | Markdown → React elements; URL allowlist; JSON-LD escapes `<`; React escapes text | Mitigated |
| T-12 | Injection via SQL/ORM | DB layer | Prisma parameterised queries; zod validation on inputs | Mitigated |
| T-13 | Elevation: CSRF on state-changing dashboard POSTs | dashboard APIs | SameSite=Lax cookie + JSON content-type; no cross-site cookie send | **Partial** — no explicit CSRF token (defence-in-depth) |
| T-14 | Elevation: refund/withdraw to attacker address | dashboard/API | BEP20 format validation; balance + over-commitment checks; fail-closed reconciliation | Mitigated (business-risk remains) |
| T-15 | Payment-URI / price manipulation at checkout | `/pay/[id]` | Server recomputes quote from live price; amount fixed server-side | Verified |
| T-16 | Webhook replay / duplication to merchant | outbound | At-least-once with stable delivery id; docs require idempotency | Mitigated (consumer-side contract) |
| T-17 | Supply chain: vulnerable transitive deps | build/runtime | `npm audit` tracked; no forced upgrades | **Partial** — 8 advisories untriaged (FIND-DEP-01) |
| T-18 | Insider: unilateral fund movement | custody | Withdrawal auth + limits; admin-only payout address | **External** — custody review required |

## 4. Out of scope / assumptions
- DNS-rebinding resolution for webhook egress (needs egress proxy/firewall).
- Cloudflare edge/WAF correctness.
- Supabase platform security and key custody.
- On-chain reorg handling beyond configured confirmation depths.
- Legal/regulatory classification of the custodial service (see compliance docs).

## 5. Open risks (tracked in `docs/audit/RISK_REGISTER.md`)
FIND-SESSION-01, FIND-RATE-01, FIND-DEP-01, FIND-LEDGER-01, FIND-DB-01,
FIND-OBS-01, FIND-DOCS-API, plus the CSRF defence-in-depth note (T-13).