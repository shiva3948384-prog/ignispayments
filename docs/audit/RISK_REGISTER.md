# IgnisPayments — Risk Register

Likelihood × Impact: L=Low, M=Medium, H=High. `EXTERNAL` = requires a qualified independent reviewer (legal / financial-custody / security).

| ID | Risk | Cat | L | I | Score | Mitigation / owner | Status |
|---|---|---|---|---|---|---|---|
| R-01 | Misstated custody model vs docs (self-custodial claim) → legal/compliance exposure | Legal/Trust | M | H | HIGH | README rewritten to **custodial**; all public claims custodial-consistent; EXTERNAL legal sign-off still advised | MITIGATED (doc) |
| R-02 | No published legal terms / privacy / AML / refund / merchant agreement | Legal | H | H | HIGH | Drafts now exist for every required policy, clearly marked **pending review**; placeholders in `lib/company.ts`; `LEGAL_REVIEW_CHECKLIST.md` | EXTERNAL |
| R-03 | Custodial hot-wallet key handling & fund segregation not independently reviewed | Financial | M | H | HIGH | Documented in `SECURITY_ARCHITECTURE.md`; specialist review before any change | EXTERNAL |
| R-04 | Derived (non-double-entry) ledger limits reconciliation & tamper-evidence | Data integrity | M | H | HIGH | Documented; propose append-only ledger; specialist review | EXTERNAL |
| R-05 | Transitive dependency advisories | Security | M | M | MEDIUM | `@opennextjs/cloudflare` patched + `postcss` pinned (8→6, 0 moderate); full Round-4 review in `FINAL_DEPENDENCY_REVIEW.md`; zod-4 / Prisma-major upgrades queued (upstream-blocked) | PARTIALLY_RESOLVED |
| R-06 | In-process rate limiting / best-effort CAPTCHA single-use across isolates | Security/Abuse | M | M | MEDIUM | Pluggable shared limiter (`DbCounterStore`/`rate_limit_hit`) that fails safe to the local limiter; proven on real Postgres in Round 4; multi-instance test added. CAPTCHA single-use still best-effort | MITIGATED |
| R-07 | Session theft: no server-side revocation, 2FA, or login history | Security | M | M | MEDIUM | DB-backed revocable sessions, TOTP 2FA + hashed recovery codes, login/security event log; verified by `auth-test.ts` | RESOLVED_AND_VERIFIED |
| R-08 | No versioned DB migrations / possible SQLite↔Postgres drift | Reliability | M | M | MEDIUM | Strategy + baselines + isolated SQLite **and real-Postgres** validation (`POSTGRES_INTEGRATION_REPORT.md`); production baseline stamp still needs approval | PARTIALLY_RESOLVED |
| R-09 | No structured logging / metrics / error tracking | Ops | H | M | MEDIUM | JSON logs + request IDs + request metrics + redaction shipped; external error tracker still absent (`ERROR_TRACKING_REQUIREMENTS.md`) | PARTIALLY_RESOLVED |
| R-10 | CSP allows `'unsafe-inline'` scripts/styles | Security | M | L | LOW-MED | `script-src-attr 'none'` + CSRF guard + body cap; nonce/hash CSP evaluated and deferred (`CSP_EVALUATION.md`); browser suite asserts policy + 0 violations | PARTIALLY_RESOLVED |
| R-11 | Missing pages → weak discoverability/trust (pricing, security, status, support) | Product | H | M | MEDIUM | All required public pages now exist; nav/footer linked | MITIGATED |
| R-12 | No automated accessibility verification | A11y | M | M | MEDIUM | Round 4: real axe + Lighthouse + heading-order + responsive/target-size suite (0 serious/critical); formal WCAG audit still external (XR-10) | MITIGATED (automated) |
| R-13 | Test suite lacks integration/API-contract/E2E/cross-viewport coverage | Quality | M | M | MEDIUM | Round 4: 16 files / 729 assertions + browser E2E (213 assertions, 16 a11y pages, 6 viewports) + real-Postgres (43) + Lighthouse (8 pages). CI still absent | MITIGATED |
| R-14 | Pricing/legal claims must not overstate ("cheaper than X", guaranteed rankings) | Legal/Trust | L | M | LOW | Content rules enforced; homepage false claims removed; no unverified competitor claims | CONTROLLED |
| R-15 | Single operator dependency for manual conversion/payouts | Operational | M | M | MEDIUM | Runbooks documented (`INCIDENT_RESPONSE.md`); `AUTO_PAYOUT_ENABLED` guardrail | OPEN |
| R-16 | Stray empty directory / stale scratch scripts in repo | Hygiene | L | L | LOW | Stray nested `cryptopay/cryptopay/public/brand` removed; `cryptocurrency-icons` unused dep removed in Round 4 | CLOSED |
| R-17 | Fake status/uptime risk if /status is hardcoded | Trust | M | M | MEDIUM | `/status` derived from real probes; shows "Unknown"/"insufficient data", never invented uptime | MITIGATED |
| R-18 | Unreviewed legal drafts (placeholder entity details) becoming indexable | Legal/Trust | M | H | HIGH | All 7 policy drafts + agreement carry `noindex` and are excluded from the sitemap; publication gated on XR-02 | MITIGATED |
| R-19 | Duplicate/shared metadata & fake sitemap freshness misleading crawlers | SEO/Trust | M | M | MEDIUM | Central `pageMetadata()` gives each page a unique title/desc/canonical + per-page OG; sitemap uses a stable `CONTENT_DATE` | RESOLVED |
| R-20 | Future edits silently breaking canonicals / noindex / sitemap / robots | SEO/Quality | M | M | MEDIUM | `scripts/seo-test.ts` (164 assertions) guards the whole search surface and runs in `npm test` | MITIGATED |
| R-21 | **Release governance:** production was deployed in Round 3 despite an explicit "no deploy" restriction | Governance | H | H | HIGH | Recorded honestly in `ROUND_4_FINAL_REPORT.md`; Round 4 performs **zero** deploy; dev isolation verified (isolated `.e2e` DB, `127.0.0.1`, no prod creds). Enforced approval gate still required | PARTIALLY_RESOLVED |
| R-22 | Production `_prisma_migrations` history is not stamped; tables exist additively | Data/Reliability | M | M | MEDIUM | Real-Postgres baseline proven reproducible (43 checks); stamping needs an approved maintenance window | PARTIALLY_RESOLVED |
| R-23 | No CI / version control in the working folder; suites are local scripts | Quality/Governance | M | M | MEDIUM | All suites are deterministic, reproducible `npm run` scripts; a CI job + git history remain future work | BLOCKED (no CI) |
| R-24 | Heading level skip (footer `h5`, step `h4`) lowered Lighthouse a11y to 98 | A11y | L | L | LOW | Fixed (`h5→h2`, `h4→h3`) and pinned by a new heading-order assertion in the browser suite | RESOLVED_AND_VERIFIED |
| R-25 | No external error-tracking / alerting backend | Ops | M | M | MEDIUM | Requirements documented (`ERROR_TRACKING_REQUIREMENTS.md`); activation blocked on operator authorisation | BLOCKED (authorisation) |

## Non-negotiables
- Never publish unreviewed legal documents as final.
- Never display fake testimonials, merchant counts, volumes, partnerships, awards, or uptime.
- Never modify production financial records, real balances, or live signing config during this program.
- Any money-movement change is blocked pending independent specialist review.

---

## Deployment Status

- **Deployed this round?** **NO** (Round 4) — risk changes are local only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production DB:** not modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
