# IgnisPayments — Security Review (internal, evidence-based)

Date: 2026-11-28. Reviewer: engineering self-assessment. **Not** a penetration
test, certification, or third-party audit.

## 1. What was reviewed
- Authentication & authorization (`lib/api-auth.ts`, `lib/admin-auth.ts`,
  `lib/session.ts`, `api/admin/*`, `api/dashboard/*`).
- Cryptography & signing (`lib/crypto.ts`, `lib/webhooks.ts`).
- Egress safety (`lib/urls.ts`), request guard (`lib/ratelimit.ts`).
- Input validation (`zod` schemas), output safety (markdown/JSON-LD).
- Security headers / CSP (`next.config.mjs`).
- Secrets handling (`lib/env.ts`, `.gitignore`).

## 2. Verified strengths
- **API keys** stored only as SHA-256 hash + last 4; constant-time compare;
  single revocable key per account; per-key rate limit (1200/min default).
- **Admin** surface 404s unless `ADMIN_PASSWORD` is set; password + email checked
  in constant time; every `/api/admin/*` route calls `isAdmin()`.
- **Sessions**: HMAC-SHA256-signed, httpOnly, SameSite=Lax, Secure in prod,
  max-age enforced server-side on decode.
- **Webhooks**: `sha256=<hmac>` over the exact raw body; constant-time verify;
  8-attempt backoff; SSRF re-validated on every attempt.
- **SSRF guard**: rejects loopback, RFC1918, link-local/metadata, CGNAT, IPv6
  ULA, decimal/hex IPv4 spellings, and non-http(s) schemes. Now covered by
  `scripts/security-test.ts` (46 assertions).
- **No XSS sink**: markdown renders to React elements; URL schemes allowlisted;
  JSON-LD escapes `<`; no `dangerouslySetInnerHTML` on user input.
- **Headers**: restrictive CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, strict
  Referrer-Policy, locked Permissions-Policy, COOP/CORP.
- **Robustness**: DB semaphore + circuit breaker + timeouts; zod at boundaries.
- **No `any`/`ts-ignore`** in `src/`; clean `tsc`.

## 3. Findings (with status)

| Ref | Severity | Finding | Status |
|---|---|---|---|
| FIND-SESSION-01 | MEDIUM | No server-side session revocation or 2FA; a stolen cookie is valid until expiry (30d merchant / 8h admin). | NOT_STARTED (needs schema + UX) |
| FIND-RATE-01 | MEDIUM | Rate limiter / CAPTCHA single-use are per-isolate; looser under multi-isolate bursts. | IMPLEMENTED (documented + tested); shared store is external |
| FIND-DEP-01 | MEDIUM | 8 transitive advisories (1 moderate, 7 high) untriaged; major upgrades are breaking. | NOT_STARTED (needs deliberate upgrade pass) |
| T-13 CSRF | LOW | No explicit CSRF token on dashboard POSTs; mitigated by SameSite=Lax + JSON. | PARTIAL (defence-in-depth recommended) |
| CSP unsafe-inline | LOW | `script-src`/`style-src` include `'unsafe-inline'` (Next.js requirement). | ACCEPTED (nonce-based CSP is a future hardening) |
| FIND-OBS-01 | MEDIUM | No structured logs, correlation IDs, metrics, or error tracker. | NOT_STARTED |
| FIND-LEDGER-01 | MEDIUM | Derived (non-double-entry) ledger. | EXTERNAL_REVIEW_REQUIRED |
| Custody | CRITICAL (business) | Custodial hot/gas/admin wallets; no KMS/HSM or independent review evidenced. | EXTERNAL_REVIEW_REQUIRED |

## 4. Verification performed this round
- `npx tsc --noEmit` → PASS.
- `npm test` → 11/11 offline test files pass (added `security-test.ts`).
- `npm run build` → PASS, 20+ public routes prerendered.
- Manual re-read of auth/authz paths and settlement/refund/withdraw routes:
  merchant scoping confirmed; refund capped by net − paid − reserved; withdrawal
  has fail-closed over-commitment reconciliation.

## 5. Explicit non-claims
- No statement of "unhackable", "certified", "audited", or "uptime guaranteed".
- No penetration test has been performed against production.
- Custody, financial-signing and reconciliation changes are **blocked** pending
  independent specialist review.

## 6. Recommended next steps (require approval)
1. Triage the 8 dependency advisories; patch non-breaking, schedule breaking
   upgrades with the regression suite.
2. Add optional session versioning (revocation) + design 2FA and login history.
3. Back the rate limiter with a shared store (KV/Durable Object/Redis).
4. Introduce correlation IDs + structured logs + an error sink.
5. Nonce-based CSP to drop `'unsafe-inline'`.
6. Independent custody + ledger review before any money-movement change.