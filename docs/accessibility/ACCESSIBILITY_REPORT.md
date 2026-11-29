# IgnisPayments — Accessibility Report (Round 4, updated Round 5)

- **Date:** 2026-11-29 (Round 4); updated Round 5
- **Task:** Round 4, Task 12 — accessibility optimization against WCAG 2.2 AA
  principles. Round 5, Task 13 — close the "claimed but not asserted" gaps for
  form-validation announcements and in-page dialogs.
- **Tools:** `axe-core` (WCAG 2.0/2.1/2.2 A+AA tags) injected into the real
  production build via Playwright/Edge, plus Lighthouse accessibility audits,
  plus targeted DOM checks.
- **Result:** axe **0 serious/critical** violations on **16 pages**; Lighthouse
  accessibility **100/100** on **all 8 audited pages**; heading order never skips
  a level on all 16 pages.

> **Automated ≠ certified.** A 100 Lighthouse/axe score is **not** a WCAG
> conformance certificate. Independent accessibility review remains
> `EXTERNAL_REVIEW_REQUIRED` (XR-10).

## 1. What was checked

| WCAG area | Check | Evidence |
|---|---|---|
| 1.4.3 Contrast | axe `color-contrast` | 0 violations after token fixes; measured at final opaque state |
| 2.1.1 Keyboard | focusable elements reachable, focus not trapped | `[a11y-keyboard] keyboard focus moves through page` |
| 2.4.3 Focus order | logical DOM order; focus-visible styles present | keyboard traversal + CSS review |
| 2.4.6 Headings & labels | sequential heading outline | **heading-order assertion, 16 pages** |
| 2.4.7 Focus visible | `:focus-visible` styles | CSS review |
| 2.5.8 Target size (min) | primary controls ≥ 24×24 px | `[responsive] primary controls meet 24x24 target` |
| 1.3.1 Info & relationships | semantic landmarks, one `<h1>` per page, labelled tables | `[public] exactly one <h1>`; dashboard `scope`/`aria-label` |
| 3.3.1/3.3.2 Labels & errors | associated form labels, invalid-form feedback | login validation assertions; **Round 5: `role="alert"` announced** |
| 4.1.2 Name/role/value | accessible names on controls | axe `link-name`/`button-name`/`label` = 0 violations |
| 1.3.1 / 4.1.3 live regions | dynamic errors/success are announced | **Round 5: `role="alert"`/`role="status"` on login+signup banners** |
| 2.3.3 Animation | reduced-motion support | `@media (prefers-reduced-motion: reduce)` in `globals.css` |
| 1.1.1 Non-text content | alt text / ARIA on images and SVG | axe `image-alt` = 0; coin SVGs are decorative with labels nearby |
| 1.4.10 Reflow | no horizontal overflow at 320–1920 px | 31 responsive assertions |
| 2.4.1 Bypass blocks | skip/nav landmarks | site nav + `<main>` on public pages |

## 2. Issues found and fixed

| # | Issue | Severity | Where | Fix | Status |
|---|---|---|---|---|---|
| A11Y-01 | Heading level skip `h2→h4` | Moderate | homepage, `/about`, `/developers` step cards | `<h4>` → `<h3>`; `.step h3` CSS | RESOLVED_AND_VERIFIED |
| A11Y-02 | Heading level skip `…→h5` on every page | Moderate | site footer column titles | `<h5>` → `<h2>`; `.footer h2` CSS | RESOLVED_AND_VERIFIED |
| A11Y-03 | Heading level skip `h1→h3` | Moderate | `/contact`, `/changelog`, `/integrations` | visually-hidden `<h2 class="sr-only">` before the section | RESOLVED_AND_VERIFIED |
| A11Y-04 | Muted text contrast below AA on some surfaces | Moderate | design token `--muted-2` | `#9a92b5` → `#655e79` (darker) | RESOLVED_AND_VERIFIED |
| A11Y-05 | "POST" method chip contrast | Moderate | `.method-post` | `#047857` → `#036b4e` (darker) | RESOLVED_AND_VERIFIED |
| A11Y-06 | No regression guard for heading order | Process | test suite | new assertion: heading order never skips a level, 16 pages | RESOLVED_AND_VERIFIED |
| A11Y-07 | Dynamically-inserted form errors were not announced to screen readers (no live region) | Moderate | `/login`, `/signup` error alerts | `role="alert"` on error alerts; `role="status"` on the signup success banner; regression assertion "login error is announced via role=alert" (scoped to `.alert-error[role="alert"]` because Next.js also renders an empty route-announcer with `role="alert"`) | RESOLVED_AND_VERIFIED |
| A11Y-08 | "Dialog focus behaviour" was claimed without a guard | Process | test suite | the site has **no in-page `<dialog>`/`role="dialog"`**; a regression assertion now enforces zero dialogs (so no focus trap is required unless one is added, in which case the test flags it) | RESOLVED_AND_VERIFIED |

All were genuine remediations. No rule was disabled, filtered, or excluded to
raise the score; the axe run uses the standard WCAG tag set with no `disableRules`.

## 3. Verification matrix

| Page | axe serious/critical | Heading order | Lighthouse a11y |
|---|---|---|---:|
| `/` | 0 | ok | 100 |
| `/pricing` | 0 | ok | 100 |
| `/about` | 0 | ok | 100 |
| `/security` | 0 | ok | 100 |
| `/currencies` | 0 | ok | — (not in Lighthouse set) |
| `/integrations` | 0 | ok | — |
| `/developers` | 0 | ok | — |
| `/changelog` | 0 | ok | — |
| `/status` | 0 | ok | — |
| `/docs` | 0 | ok | 100 |
| `/support` | 0 | ok | 100 |
| `/contact` | 0 | ok | — |
| `/blog` | 0 | ok | 100 |
| `/blog/e2e-synthetic-article` | 0 | ok | 100 |
| `/verify` | 0 | ok | — |
| `/login` | 0 | ok | — |

## 4. Remaining gaps (not closable by automated tools)

| Gap | Why it stays open | Status |
|---|---|---|
| Screen-reader walkthrough (NVDA/JAWS/VoiceOver) | requires a human specialist with the assistive tech | EXTERNAL_REVIEW_REQUIRED (XR-10) |
| Formal WCAG 2.2 AA conformance statement | automated tools cover roughly a third of success criteria | EXTERNAL_REVIEW_REQUIRED (XR-10) |
| Authenticated dashboard a11y under real data volumes | only synthetic rows were audited | PARTIALLY_RESOLVED |
| Cognitive / plain-language review of legal drafts | legal text is pending legal review itself | EXTERNAL_REVIEW_REQUIRED |

## 5. Status

| Item | Status |
|---|---|
| Automated WCAG A/AA checks (axe) on 16 pages | RESOLVED_AND_VERIFIED |
| Lighthouse accessibility 100 on 8 pages | RESOLVED_AND_VERIFIED |
| Heading-order correctness + regression guard | RESOLVED_AND_VERIFIED |
| Contrast token remediation | RESOLVED_AND_VERIFIED |
| Keyboard/focus/target-size checks | RESOLVED_AND_VERIFIED |
| Form-validation announcements (live regions) | RESOLVED_AND_VERIFIED (Round 5) |
| No in-page dialog / focus-trap requirement | RESOLVED_AND_VERIFIED (Round 5) |
| Formal WCAG 2.2 AA certification | EXTERNAL_REVIEW_REQUIRED |

---

## Deployment Status

- **Deployed this round?** **NO** — accessibility changes are local only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.