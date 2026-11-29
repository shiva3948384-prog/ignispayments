# IgnisPayments — SEO Progress Tracker

Statuses: `NOT_STARTED` · `IN_PROGRESS` · `IMPLEMENTED` · `VERIFIED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED`

Last updated: 2026-11-28 (**Round 3 — Advanced SEO**)

> **Round 3 scope:** advanced SEO, technical optimization and search-engine
> readiness — implemented in the real repository with tests and an evidence-based
> scorecard. No production deploy. No live financial operations. No fake scores,
> guaranteed rankings, or fabricated claims.
>
> **Priority change:** SEO moved from `DEFERRED` → `IN_PROGRESS` this round.

## Phase table

| # | Phase | Status | Evidence / notes |
|---|---|---|---|
| 1 | Metadata architecture | VERIFIED | New `src/lib/metadata.ts` `pageMetadata()`: unique title, description, canonical + per-page OG/Twitter. Fixes the old shared-OG bug (SEO-01). Every public page migrated. |
| 2 | Route indexability matrix | VERIFIED | `docs/seo/ROUTE_INDEXABILITY_MATRIX.md`; driven by `PUBLIC_ROUTES` / `NOINDEX_ROUTES` / `DISALLOW` in `src/lib/seo.ts`. |
| 3 | Title & description quality | VERIFIED | Descriptions unique, ~120–160 chars; generic titles ("About", "Security", …) upgraded to descriptive, intent-shaped titles. Asserted by `seo-test.ts`. |
| 4 | Canonical strategy | VERIFIED | Single apex host, no `www`; self-referencing canonical on every page; `/` normalised with trailing slash. Asserted by `seo-test.ts`. |
| 5 | Sitemap correctness | VERIFIED | `sitemap.ts` over pure `sitemapEntries()`; stable `CONTENT_DATE` `lastModified` (no per-request "now"); public routes + published posts only. |
| 6 | robots.txt | VERIFIED | `robots.ts` over pure `robotsConfig()`; AI-crawler allow-list; sitemap ref; `/api/ /dashboard /admin /pay/ /link/ /demo` disallowed; `SEO_NOINDEX=1` global switch. |
| 7 | Structured data | VERIFIED | `Organization`/`WebSite` (`siteSchema`), `BreadcrumbList` (`breadcrumbSchema`, added to articles), `BlogPosting`, `FAQPage`. No fabricated ratings/addresses. |
| 8 | Semantic HTML & headings | VERIFIED | `/docs` gained `<main>` + single `<h1>`; verified one `<h1>` + one `<main>` on every public page (PageHero/LegalDoc supply the heading). |
| 9 | Internal linking | VERIFIED | `/about` and `/security` were orphans → linked from the footer. All 30 internal links resolve; asserted by `seo-test.ts`. |
| 10 | Content quality | VERIFIED | `docs/seo/CONTENT_QUALITY_AUDIT.md`: no thin/duplicated indexable content; homepage FAQ min-invoice corrected to `$0.10`. |
| 11 | Trust & E-E-A-T | VERIFIED | `docs/seo/TRUST_AND_CONTENT_REVIEW.md`; no fabricated claims; legal drafts de-indexed; competitor article corrected + attributed. |
| 12 | Social & icons | VERIFIED | Per-page OG/Twitter, 1200×630 card, favicon set, `/manifest.webmanifest` route; **one brand favicon on every page, including articles** (cover images are social-only). Asserted by `seo-test.ts`. |
| 13 | Core Web Vitals (source) | IMPLEMENTED (source-level) | Static prerender for marketing pages; no render-blocking additions. **No Lighthouse/CWV number claimed** (no browser runner). |
| 14 | Rendering & caching | VERIFIED | Prerender vs `force-dynamic` audited; sitemap/blog dynamic by design (Supabase Storage). CDN-cacheable static pages. |
| 15 | Mobile & a11y (source) | IMPLEMENTED (source-level) | Responsive classes + landmarks reviewed; dashboard tables already have `scope`/`aria-label`. Formal WCAG audit remains external (XR-10). |
| 16 | 404 & redirects | VERIFIED | Branded `not-found.tsx` returns HTTP 404 with `robots: noindex`; `/demo` 302s into `/pay/`; no soft-404s. |
| 17 | Search Console readiness | EXTERNAL_REVIEW_REQUIRED | `docs/seo/SEARCH_CONSOLE_GUIDE.md` (manual, external). Not run from code; requires owner's Google account + live deploy. |
| 18 | Internationalisation / hreflang | VERIFIED | Single `en` locale; `inLanguage: "en"` set; hreflang correctly N/A. Documented. |
| 19 | Automated SEO tests | VERIFIED | `scripts/seo-test.ts` — 164 assertions, registered in `run-tests.mjs` + `package.json`. |
| 20 | Final report | VERIFIED | `docs/seo/FINAL_SEO_REPORT.md`. |

## Discovery refs (from the initial audit)

| Ref | Status | Notes |
|---|---|---|
| SEO-01 shared OG card on every page | RESOLVED | `pageMetadata()` derives per-page OG/Twitter. |
| SEO-02 unreviewed legal drafts indexable | RESOLVED | `noindex` on all 7 policy pages + agreement. |
| SEO-03 inconsistent de-index of private routes | RESOLVED | `/login /signup /verify /pay /link /dashboard` set. |
| SEO-04 fake sitemap freshness | RESOLVED | Stable `CONTENT_DATE`. |
| SEO-05 public pages missing from sitemap | RESOLVED | All 13 static routes + posts included. |
| SEO-06 orphan pages (`/about`, `/security`) | RESOLVED | Footer links added. |
| SEO-07 `/docs` missing landmark + `<h1>` | RESOLVED | `<main>` + single `<h1>` added. |
| SEO-08 terse titles | RESOLVED | Descriptive titles. |
| SEO-09 no `BreadcrumbList` | RESOLVED | Added to `blog/[slug]`. |
| SEO-10 competitor article accuracy | RESOLVED | Attributed + corrected minimums + disclaimer. |
| SEO-11 wrong homepage min-invoice | RESOLVED | Corrected to `$0.10`. |
| SEO-12 no staging de-index switch | RESOLVED | `SEO_NOINDEX=1`. |
| SEO-13 no SEO regression test | RESOLVED | `scripts/seo-test.ts`. |

## Blocked / external

- Real index coverage, rankings, traffic, Core Web Vitals field data → require
  live Search Console (external).
- Backlink acquisition → ongoing marketing, not code.
- Legal-page indexability → blocked on XR-02 legal review.
