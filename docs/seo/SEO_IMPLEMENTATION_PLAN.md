# IgnisPayments — SEO Implementation Plan

- **Date:** 2026-11-28
- **Round:** 3 — Advanced SEO, Technical Optimization & Search Engine Readiness
- **Status legend:** `NOT_STARTED` · `IN_PROGRESS` · `IMPLEMENTED` · `VERIFIED` · `BLOCKED` · `EXTERNAL_REVIEW_REQUIRED`

## Non-negotiables (apply to every phase)

- Preserve the existing stack, branding, UI, auth, security posture and API
  contracts. **No rebuild, no redesign, no pricing change.**
- No production deployment, no production DB migration, no live financial
  operations. Any financial test uses synthetic/isolated data only.
- No fake SEO scores, no guaranteed rankings, no keyword stuffing, no
  cloaking/doorway pages, no fake reviews/merchant counts/volumes, no
  `AggregateRating`, no unsupported legal/security claims.
- Unreviewed legal drafts must not be indexed. Private dashboard/admin/financial
  routes must be excluded from search engines. robots.txt is a crawling
  directive, not a security mechanism.
- After each change: run the tests. Never disable or weaken a test.

## The 20 phases

| # | Phase | Goal |
|---|---|---|
| 1 | Metadata architecture | Central `pageMetadata()` builder: unique title, description, canonical + matching per-page OG/Twitter. |
| 2 | Route indexability matrix | Classify every route as INDEX / NOINDEX / DISALLOW with rationale. |
| 3 | Title & description quality | Unique, human-written, intent-shaped, length-bounded per page. |
| 4 | Canonical strategy | One canonical host (apex, no `www`), self-referencing canonicals, trailing-slash policy. |
| 5 | Sitemap correctness | Pure builder, stable `lastModified`, public routes + published posts only. |
| 6 | robots.txt | Crawl policy, AI-crawler allow-list, sitemap ref, staging de-index switch. |
| 7 | Structured data | Org / WebSite / BreadcrumbList / BlogPosting / FAQ — parseable, no fabricated ratings. |
| 8 | Semantic HTML & headings | One `<h1>` per page, correct landmarks (`<main>`), logical outline. |
| 9 | Internal linking | Every public page reachable from nav/footer; no orphans; descriptive anchors. |
| 10 | Content quality | Thin-content check, factual accuracy, no duplicated boilerplate as the whole page. |
| 11 | Trust & E-E-A-T | Honest claims, disclaimers, no invented company facts, draft notices. |
| 12 | Social & icons | OG/Twitter cards per page, valid manifest, favicon set, one brand favicon on every page (cover images are social-only). |
| 13 | Core Web Vitals (source) | Static rendering, no render-blocking surprises, image/asset review. |
| 14 | Rendering & caching | Prerender vs dynamic audit; CDN cacheability; correct `robots` on dynamic. |
| 15 | Mobile & a11y (source) | Responsive classes, landmark/`aria` review, focus styles. |
| 16 | 404 & redirects | Branded 404 with 404 status; redirect behaviour sane; no soft-404s. |
| 17 | Search Console readiness | A precise, manual, external setup + verification guide. |
| 18 | Internationalisation / hreflang | Decide and document (single `en` locale → no hreflang needed). |
| 19 | Automated SEO tests | Offline regression suite guarding every directive above. |
| 20 | Final report | Evidence-based scorecard; explicit non-claims; release status. |

## Evidence & docs produced

- `docs/seo/INITIAL_SEO_AUDIT.md` — findings by severity.
- `docs/seo/SEO_PROGRESS_TRACKER.md` — phase status + evidence.
- `docs/seo/ROUTE_INDEXABILITY_MATRIX.md` — every route's index policy.
- `docs/seo/CONTENT_QUALITY_AUDIT.md` — per-page content review.
- `docs/seo/TRUST_AND_CONTENT_REVIEW.md` — trust/E-E-A-T review.
- `docs/seo/SEARCH_CONSOLE_GUIDE.md` — manual GSC setup (external).
- `docs/seo/FINAL_SEO_REPORT.md` — final report + scorecard.
- `scripts/seo-test.ts` — the offline regression suite.
- Updated `docs/audit/*` and `docs/deployment/RELEASE_CHECKLIST.md`.

## Out of scope / blocked

- Real rankings, traffic, or index coverage (requires real Search Console data).
- Backlink acquisition (external, ongoing marketing — not code).
- Non-`en` locales (the product ships a single English locale; hreflang is N/A).
