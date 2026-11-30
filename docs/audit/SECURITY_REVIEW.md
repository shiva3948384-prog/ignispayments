# Security Review

Scope: authentication, session, 2FA, CSRF, CSP/headers, rate limiting, SSRF, webhook signing, log redaction, error tracking, and the security posture of the proposed payout/swap paths.

**Evidence:** `npm test` security suites all green:

| Suite | Assertions | Result |
|---|---|---|
| `scripts/security-test.ts` | 46 | pass |
| `scripts/auth-test.ts` | 69 | pass |
| `scripts/observability-test.ts` | 121 | pass |
| `scripts/contract-test.ts` (headers/CSP/CSRF) | 76 | pass |
| `scripts/payouts-test.ts` (webhook HMAC/retry) | 171 | pass |
| `scripts/audit/*` (this audit) | 313 | pass |

---

## 1. Authentication & session

| Control | State | Evidence |
|---|---|---|
| Password hashing | scrypt-style hash + verify (`crypto.ts:88-101`) | `auth-test` |
| Signed session cookie | HMAC-signed token, decoded only via `decodeSessionToken` | `auth-test` "the session lookup decodes only the signed cookie" |
| `httpOnly`, `SameSite=Lax`, `Secure` in prod, path `/` | ✓ | `auth-test` cookie policy group |
| Server-side revocation | `Session` rows; revoke one / revoke all | `auth-test` session-revocation group |
| **Password change revokes all sessions** | ✓ | `auth-test` "no session survives the password change" |
| UI hint cookie | distinct name, explicitly **non-`httpOnly`**, never read as a session | `auth-test` |
| Session max age | 30 days (`session.ts:10`) | code |

## 2. Second factor (TOTP) & recovery

| Control | State | Evidence |
|---|---|---|
| TOTP RFC 6238 vectors | counters 1 / 1111111109 / 1234567890 / 2000000000 → expected codes | `auth-test` |
| ±1 window tolerance | accepted | `auth-test` "one-step-old code is tolerated" |
| Recovery codes | 8 codes, `XXXX-XXXX`, stored as 64-hex hashes, single-use | `auth-test` |
| Recovery code reuse | rejected; consumed hash removed | `auth-test` |
| 2FA-disabled / unknown merchant | rejected | `auth-test` |
| 2FA challenge token | signed, tamper-rejected, expiry | `auth-test` |

## 3. CSRF & headers

| Control | State | Evidence |
|---|---|---|
| CSRF origin/referer guard on mutating methods | POST/PUT/PATCH/DELETE checked; GET allowed | `security-test`, `auth-test` |
| Same-origin / `www` alias allowed, evil origin blocked | ✓ | `auth-test` |
| CSP: `script-src-attr 'none'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `upgrade-insecure-requests` | ✓ | `contract-test` |
| HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` | ✓ | `contract-test`, `worker.ts:51-58` |
| Body-size cap on mutating requests | ✓ | `contract-test` "middleware enforces a body-size cap" |

## 4. Rate limiting

| Control | State | Evidence |
|---|---|---|
| Fixed-window limiter | `decide(count, limit, resetAt, now)` | `observability-test`, `security-test` |
| Shared DB-backed store + atomic RPC | `DbCounterStore`, `rate_limit_hit` | `observability-test` |
| Multi-instance consistency | 50 concurrent hits counted exactly | `observability-test` |
| Transient store failure → fallback | does **not** disable the limiter; recovers | `observability-test` |
| Fallback is per-process (known limitation) | documented | `observability-test` "fallback state is not shared cluster-wide" |
| Edge global flood ceiling | 1200/min/IP | `worker.ts:44` |
| Strike escalation + tarpit | ✓ | `security-test` |

## 5. SSRF & request guard

| Control | State | Evidence |
|---|---|---|
| Outbound URL allowlist | public http/https only; loopback, localhost, cloud metadata, private ranges, CGNAT, IPv6 loopback/ULA, decimal/hex IP spellings, `file:`/`gopher:` refused | `security-test` (16) |
| `.internal` suffix refused | ✓ | `security-test` |
| Attack UA flagged | `sqlmap` etc. | `security-test` |
| Honeypot paths (`/.env`, `/wp-login.php`) → 404 + strike | ✓ | `security-test` |
| `clientIp` precedence | `cf-connecting-ip` > `x-real-ip` > right-most XFF | `security-test` |
| Method guard | TRACE rejected | `security-test` |

## 6. Webhook signing

| Control | State | Evidence |
|---|---|---|
| HMAC-SHA512 | known vector | `payouts-test` |
| Canonical JSON | sorts keys, keeps array order | `payouts-test` |
| `timingSafeEqualHex` | constant-time compare | `payouts-test` |
| Raw + canonical verification | both accepted, tamper/short/wrong secret rejected | `payouts-test` |
| Retry policy | retries on 500/429/408/transport; **not** on 400/404/200; max attempts | `payouts-test` |
| Headers | `x-ignis-signature`, `x-nowpayments-sig`, event + delivery ids | `webhook.service.ts:140-143` |

## 7. Log redaction & error tracking

| Control | State | Evidence |
|---|---|---|
| Redacts 34+ sensitive keys (password, session, apiKey, authorization, cookie, mnemonic, privateKey, recoveryCode, otp, seed, credential, bearer, signature, csrf, captcha, card, cvv, iban, ssn, passport, phone, dob, email, address) | ✓ | `observability-test` |
| Case-insensitive + nested + arrays | ✓ | `observability-test` |
| Long values truncated | ✓ | `observability-test` |
| IP masked; query string stripped | ✓ | `observability-test` |
| Sentry sink: DSN parse, kill switch, redaction, stack parsing, Windows paths, network-failure swallow | ✓ | `observability-test` |
| Sink never throws | ✓ | `observability-test` |

## 8. Secrets hygiene

- A `ghp_…` GitHub token was observed in the prior working session. It is **not** committed in tracked source (`grep` found none), but it should be **rotated/revoked** as routine hygiene and removed from any shell history or remote config.
- `next.config` is asserted to embed **no** secret literal (`isolation-test`).
- `describeEnv` never prints secret values (`env-test`).
- Public metadata/pages are asserted to contain no service-role key, private key, mnemonic, or env reference (`seo-test`).

## 9. Security findings specific to money paths

| ID | Finding | Severity |
|---|---|---|
| F-06/F-07/F-08 | Live payout/forward races can double-pay or drain merchant float | **Critical** |
| F-09 | Refund check-then-create race | High |
| F-04 | Hardcoded email commission exemption | High |
| F-18 | Edge cron header says "heartbeat" but moves money | High |
| F-19 | Proposed mass-payout worker relies on optional atomic ports; a production store that omits `claimItem`/`reserve` silently degrades to a racy path (documented, but must be made mandatory) | Medium |
| F-20 | `worker.ts` is `@ts-nocheck`; the guard/cron glue is not type-checked | Medium |

## 10. External gates (unchanged)

XR-03 (KMS/HSM key management), XR-08 (pen-test), XR-11 (bespoke auth stack), XR-12 (payout signing/nonce), XR-13 (contracts) remain **`EXTERNAL_REVIEW_REQUIRED`**. Internal tests cannot grant them.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**