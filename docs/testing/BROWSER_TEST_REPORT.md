# IgnisPayments — Browser End-to-End Test Report (Round 4, updated Round 5 & Round 6)

- **Date:** 2026-11-29 (Round 4); updated Round 5 and Round 6
- **Task:** Round 4, Tasks 8 / 11 / 12 — real browser E2E, mobile responsiveness,
  and automated accessibility. Round 5 adds CSP `style-src` assertions and
  accessibility live-region / no-dialog assertions. Round 6 adds a CSP
  inline-script **provenance** assertion.
- **Tooling:** `playwright-core` driving **Microsoft Edge** (installed channel,
  headless) + **axe-core** injected at runtime. No test framework is stubbed and
  no assertion is skipped.
- **Target:** the **production build** (`next start`) of the local repository on
  `http://127.0.0.1:3100`, backed by an **isolated, synthetic SQLite database**
  (`cryptopay/.e2e/e2e.db`) and an offline mock Supabase storage on `127.0.0.1:54321`.
- **Result:** **218 / 218 assertions passed, 0 failed, 0 skipped.**
  Artifacts: `.e2e/browser-results.json`.

> **No production contact.** The suite never touches `ignispayments.in`, the
> production Supabase database, a real wallet, or real funds. The only account is
> `e2e.merchant@ignis.test` and the only data is synthetic (`E2E-ORDER-1`,
> `TE2eSyntheticAddress…`). Financial screens render synthetic rows; no payment,
> payout, withdrawal, sweep, refund or settlement is executed.

## 1. Environment

| Item | Value |
|---|---|
| App | `next start` on the checked-in production build (`output: standalone` note applies) |
| `NODE_ENV` | `production` |
| Database | isolated SQLite `.e2e/e2e.db` (synthetic schema + seed) |
| Storage | offline mock on `127.0.0.1:54321` |
| CAPTCHA | disabled (`CAPTCHA_ENABLED=false`) for the synthetic flow |
| Financial automation | watcher / sweep / swap / payout all disabled |
| Merchant | `e2e.merchant@ignis.test` / `E2e!Passw0rd-2026` |
| Browser | Microsoft Edge (headless), viewports 320–1920 px |

## 2. Coverage by group

| Group | Assertions | What it proves |
|---|---:|---|
| `public` | 70 | 14 public routes return 200, have `<title>`, exactly one `<h1>`, expected content, and a self-referencing canonical |
| `security` | 18 | CSP present and strict (no `unsafe-eval`, no wildcard scripts, `script-src-attr 'none'`, **`style-src 'self'`**, `object-src`/`frame-ancestors`/`base-uri` locked), `nosniff`, `DENY`, strict referrer, Permissions-Policy, COOP, HSTS, no `X-Powered-By`; **0 CSP violations** while browsing; **R6: every inline `<script>` is Next's `__next_f` bootstrap or a parsable JSON-LD block (0 others)** |
| `seo` | 20 | legal drafts + auth/verify routes are `noindex`; private routes stay de-indexed |
| `nav` | 1 | desktop navigation works |
| `mobile` | 4 | mobile menu control visible, opens, shows links, navigates |
| `a11y-keyboard` | 1 | keyboard focus moves through the page (focus not trapped) |
| `errors` | 3 | unknown route → 404, branded 404 copy, a way home |
| `auth` | 7 | unauthenticated `/dashboard` → `/login`; empty form invalid; invalid email rejected; valid credentials reach `/dashboard`; missing cookie → `/login`; logout control present; logout returns to `/login` |
| `dashboard` | 26 | seeded payment renders; 8 dashboard routes return 200, stay authenticated, and are `noindex`; refunds empty state shown |
| `responsive` | 31 | no horizontal overflow at **320/360/390/414/768/1024/1440/1920 px**; hamburger at ≤390 px; desktop nav at ≥1024 px; primary controls meet the 24×24 px target |
| `a11y` | 34 | axe serious/critical = 0 **and** heading order never skips a level, on **16 pages**; **login error is announced via `role="alert"`**; **no in-page `<dialog>`** (so no focus trap is needed) |
| `console` | 3 | no uncaught console errors, no failed network requests, no unexpected 4xx/5xx |
| **Total** | **218** | **0 failed, 0 skipped** |

## 3. Accessibility detail (axe-core)

Sixteen pages were audited with the WCAG 2.0/2.1/2.2 A+AA tag set:

`/` · `/pricing` · `/about` · `/security` · `/currencies` · `/integrations` ·
`/developers` · `/changelog` · `/status` · `/docs` · `/support` · `/contact` ·
`/blog` · `/blog/e2e-synthetic-article` · `/verify` · `/login`

- **0 serious/critical violations** on every page.
- **Heading order never skips a level** on every page (regression assertion).
- Entrance animations are allowed to settle with a bounded wait, so contrast is
  measured on the final opaque state (not mid-fade).
- **Round 5:** dynamic login errors are asserted to appear in a
  `.alert-error[role="alert"]` live region (a dedicated, unmonitored page is used
  so the *intentional* 401 does not trip the global "no unexpected 4xx" checks;
  the error banner is targeted specifically because Next.js also renders an empty
  route-announcer with `role="alert"`). The suite also asserts the site has **no
  in-page `<dialog>` / `role="dialog"`** (so no focus trap is required unless one
  is added later, in which case the guard fails loudly).

### Issues found and fixed this round

| Issue | Where | Fix |
|---|---|---|
| Heading level skipped `h1→h3` | `/contact` channel cards | added a visually-hidden `<h2>` (`sr-only`) before the cards |
| Heading level skipped `h1→h3` | `/changelog`, `/integrations` | added a visually-hidden `<h2>` before the lists |
| Heading level skipped `h2→h4` | homepage + `/about` + `/developers` step cards | `<h4>` → `<h3>` (CSS selector updated) |
| Heading level skipped `h?→h5` | site footer column titles on **every** page | `<h5>` → `<h2>` (CSS selector updated) |
| Contrast of muted text / POST method chip | design tokens | `--muted-2` `#9a92b5 → #655e79`; `.method-post` `#047857 → #036b4e` |

These are genuine remediation, not suppression: the heading outlier that held
Lighthouse accessibility at 98 is now **100**.

## 4. Responsiveness detail

| Viewport | Horizontal overflow | Navigation |
|---|---|---|
| 320 px | none | hamburger visible |
| 360 px | none | hamburger visible |
| 390 px | none | hamburger visible |
| 414 px | none | — |
| 768 px | none | — |
| 1024 px | none | desktop nav visible |
| 1440 px | none | desktop nav visible |
| 1920 px | none | desktop nav visible |

The premium theme is unchanged; only heading semantics and two contrast tokens
were corrected.

## 5. What was **not** tested (honest limits)

- No real payment, payout, withdrawal, sweep, swap, refund or settlement was
  executed (by design).
- No production account, credential, wallet, or live data was used.
- Authenticated dashboard coverage uses a synthetic merchant with synthetic
  rows; it does not prove behaviour under real fund amounts.
- The suite is **not** wired into a remote CI (the local repo has no remote and
  no runner). It is a deterministic `npm run e2e:browser` script.
- Automated tools cannot certify WCAG conformance → `EXTERNAL_REVIEW_REQUIRED`
  (XR-10).

## 6. Reproduction

```sh
# from cryptopay/
npm run e2e:browser          # browser suite only
npm run e2e:full             # browser suite + 8-page Lighthouse lab audit
```

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — the suite runs against a local build only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Production data:** **not read or modified**.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.