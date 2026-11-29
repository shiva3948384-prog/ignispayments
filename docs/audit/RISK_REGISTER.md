# IgnisPayments — Risk Register

Likelihood × Impact: L=Low, M=Medium, H=High. `EXTERNAL` = requires a qualified independent reviewer (legal / financial-custody / security).

| ID | Risk | Cat | L | I | Score | Mitigation / owner | Status |
|---|---|---|---|---|---|---|---|
| R-01 | Misstated custody model vs docs (self-custodial claim) → legal/compliance exposure | Legal/Trust | M | H | HIGH | README rewritten to **custodial**; all public claims custodial-consistent; EXTERNAL legal sign-off still advised | MITIGATED (doc) |
| R-02 | No published legal terms / privacy / AML / refund / merchant agreement | Legal | H | H | HIGH | Every required policy now has finalized copy with the operator's published details (`lib/company.ts`); legal review still open (XR-02) and pages remain `noindex`; `LEGAL_REVIEW_CHECKLIST.md` | EXTERNAL |
| R-03 | Custodial hot-wallet key handling & fund segregation not independently reviewed | Financial | M | H | HIGH | Documented in `SECURITY_ARCHITECTURE.md`; specialist review before any change | EXTERNAL |
| R-04 | Derived (non-double-entry) ledger limits reconciliation & tamper-evidence | Data integrity | M | H | HIGH | Documented; propose append-only ledger; specialist review | EXTERNAL |
| R-05 | Transitive dependency advisories | Security | M | M | MEDIUM | `@opennextjs/cloudflare` patched + `postcss` pinned (8→6, 0 moderate); full review in `FINAL_DEPENDENCY_REVIEW.md`; Round 5 executed isolated zod-4 (TON address/BOC byte-identical) and Prisma-7 (schema valid) compatibility experiments; upgrades still upstream-blocked | PARTIALLY_RESOLVED |
| R-06 | In-process request guard / CAPTCHA once-only across isolates | Security/Abuse | M | M | MEDIUM | Pluggable shared limiter (`DbCounterStore`/`rate_limit_hit`) that fails safe to the local limiter; proven on real Postgres in Round 4; Round 5 adds an HTTP-level two-instance E2E (25/25: cross-instance sharing, exact concurrency, fail-safe, recovery). **Follow-up (2026-11-29): CAPTCHA result tokens are now once-only across isolates too** — the consumer records each token's `jti` through the same shared counter store (`checkRateLimit` limit 1, IP-bound + short-lived), with a per-isolate `Map` fast path and an offline two-isolate test (`captcha-test.ts`) | MITIGATED |
| R-07 | Session theft: no server-side revocation, 2FA, or login history | Security | M | M | MEDIUM | DB-backed revocable sessions, TOTP 2FA + hashed recovery codes, login/security event log; verified by `auth-test.ts` | RESOLVED_AND_VERIFIED |
| R-08 | No versioned DB migrations / possible SQLite↔Postgres drift | Reliability | M | M | MEDIUM | Strategy + baselines + isolated SQLite **and real-Postgres** validation; Round 5 exercises `_prisma_migrations` stamping and schema-fingerprint drift detection on a real cluster; production baseline stamp still needs approval | PARTIALLY_RESOLVED |
| R-09 | No structured logging / metrics / error tracking | Ops | H | M | MEDIUM | JSON logs + request IDs + request metrics + redaction shipped; Round 5 expands redaction to credential/PII classes and adds a no-op error-tracker adapter seam; external tracker still absent (`ERROR_TRACKING_REQUIREMENTS.md`) | PARTIALLY_RESOLVED |
| R-10 | CSP allows `'unsafe-inline'` scripts/styles | Security | M | L | LOW-MED | `script-src-attr 'none'` + CSRF guard + body cap; nonce/hash CSP evaluated and deferred; Round 5 split `style-src` (inline `<style>` elements blocked) from `style-src-attr`, browser suite asserts policy + 0 violations. Round 6 adds a browser guard proving every inline script is Next's RSC bootstrap or static JSON-LD (0 others). Script `unsafe-inline` remains (Next bootstrap) | PARTIALLY_RESOLVED |
| R-11 | Missing pages → weak discoverability/trust (pricing, security, status, support) | Product | H | M | MEDIUM | All required public pages now exist; nav/footer linked | MITIGATED |
| R-12 | No automated accessibility verification | A11y | M | M | MEDIUM | Round 4: real axe + Lighthouse + heading-order + responsive/target-size suite (0 serious/critical); Round 5 adds live-region `role="alert"`/`role="status"` form announcements and a no-dialog guard; formal WCAG audit still external (XR-10) | MITIGATED (automated) |
| R-13 | Test suite lacks integration/API-contract/E2E/cross-viewport coverage | Quality | M | M | MEDIUM | Round 4: 16 files / 729 assertions + browser E2E + real-Postgres (43) + Lighthouse. Round 5: 17 files incl. isolation guard (42), HTTP rate-limit E2E (25/25), real-Postgres (51/51), browser (2 a11y assertions added). Round 6: offline **831**, browser **218**, Postgres **52**, isolation **60**, real-Postgres rate-limit HTTP **24/24**, Lighthouse **16/16**. CI still absent | MITIGATED |
| R-14 | Pricing/legal claims must not overstate ("cheaper than X", guaranteed rankings) | Legal/Trust | L | M | LOW | Content rules enforced; homepage false claims removed; no unverified competitor claims | CONTROLLED |
| R-15 | Single operator dependency for manual conversion/payouts | Operational | M | M | MEDIUM | Runbooks documented (`INCIDENT_RESPONSE.md`); `AUTO_PAYOUT_ENABLED` guardrail | OPEN |
| R-16 | Stray empty directory / stale scratch scripts in repo | Hygiene | L | L | LOW | Stray nested `cryptopay/cryptopay/public/brand` removed; `cryptocurrency-icons` unused dep removed in Round 4 | CLOSED |
| R-17 | Fake status/uptime risk if /status is hardcoded | Trust | M | M | MEDIUM | `/status` derived from real probes; shows "Unknown"/"insufficient data", never invented uptime | MITIGATED |
| R-18 | Unreviewed legal copy becoming indexable before counsel sign-off | Legal/Trust | M | H | HIGH | All 7 policy pages + agreement carry `noindex` and are excluded from the sitemap even though the operator details are now published; indexing gated on XR-02 | MITIGATED |
| R-19 | Duplicate/shared metadata & fake sitemap freshness misleading crawlers | SEO/Trust | M | M | MEDIUM | Central `pageMetadata()` gives each page a unique title/desc/canonical + per-page OG; sitemap uses a stable `CONTENT_DATE` | RESOLVED |
| R-20 | Future edits silently breaking canonicals / noindex / sitemap / robots | SEO/Quality | M | M | MEDIUM | `scripts/seo-test.ts` (164 assertions) guards the whole search surface and runs in `npm test` | MITIGATED |
| R-21 | **Release governance:** production was deployed in Round 3 despite an explicit "no deploy" restriction | Governance | H | H | HIGH | Recorded honestly in `ROUND_4_FINAL_REPORT.md`; Round 4/5 perform **zero** deploy. Round 5 converts the auto-deploy workflow to `workflow_dispatch`-only with a typed `DEPLOY` confirmation and adds an isolation guard test. **Round 6 adds a local confirmation gate** (`scripts/require-deploy-confirmation.mjs`): `npm run cf:deploy` refuses to build/upload unless `IGNIS_CONFIRM_DEPLOY=DEPLOY` is set (pinned by the isolation guard). An enforced *remote* approval gate + branch protection is still required | PARTIALLY_RESOLVED |
| R-22 | Production `_prisma_migrations` history is not stamped; tables exist additively | Data/Reliability | M | M | MEDIUM | Real-Postgres baseline proven reproducible; Round 5 exercises `_prisma_migrations` stamping + drift detection on a real cluster (mechanics only). Production stamp still needs an approved maintenance window | PARTIALLY_RESOLVED |
| R-23 | No CI / version control in the working folder; suites are local scripts | Quality/Governance | M | M | MEDIUM | All suites are deterministic `npm run` scripts. Round 5 adds a **local-only** git repository (no remote, no push), hardened ignore rules, and `npm run verify` gates. Round 6 makes the isolation guard assert that every app/DB harness calls `assertIsolatedDatabase()` and that no verify/CI step deploys. A remote/CI pipeline remains future work | PARTIALLY_RESOLVED |
| R-24 | Heading level skip (footer `h5`, step `h4`) lowered Lighthouse a11y to 98 | A11y | L | L | LOW | Fixed (`h5→h2`, `h4→h3`) and pinned by a new heading-order assertion in the browser suite | RESOLVED_AND_VERIFIED |
| R-25 | No external error-tracking / alerting backend | Ops | M | M | MEDIUM | Requirements documented (`ERROR_TRACKING_REQUIREMENTS.md`); activation blocked on operator authorisation | BLOCKED (authorisation) |

## Non-negotiables
- Never publish unreviewed legal documents as final.
- Never display fake testimonials, merchant counts, volumes, partnerships, awards, or uptime.
- Never modify production financial records, real balances, or live signing config during this program.
- Any money-movement change is blocked pending independent specialist review.

---

## Deployment Status

- **Deployed?** **YES** — the legal-content release was deployed to production via the gated `cf:deploy` path with explicit operator approval.
- **Live version:** `f82af645-41f5-476e-bcee-948138424199`.
- **Previous / rollback version:** `6976cdda-32bf-4670-be49-abfad6673149`.
- **Production DB:** not modified (no migration run).
- **Local code fix (2026-11-29, R-06):** implemented and verified locally; **not deployed** — the live version above is unchanged.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
