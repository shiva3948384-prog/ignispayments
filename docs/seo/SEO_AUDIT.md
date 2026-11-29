# IgnisPayments — SEO Status

> **SUPERSEDED (2026-11-28).** This document recorded the *deferred* SEO state and
> is kept only for history. The dedicated SEO task has now run — see
> [`INITIAL_SEO_AUDIT.md`](./INITIAL_SEO_AUDIT.md),
> [`SEO_PROGRESS_TRACKER.md`](./SEO_PROGRESS_TRACKER.md) and
> [`FINAL_SEO_REPORT.md`](./FINAL_SEO_REPORT.md).

**Historical status: DEFERRED by explicit user instruction (2026-11-28).**
No SEO optimization work was performed in that round. Existing SEO was
**preserved, not removed or broken**.

## What this document was
A record of the SEO baseline at the time of deferral, so the dedicated SEO task
could resume without rework.

## 1. Originally deferred (now addressed — see the tracker)
- Technical SEO optimization
- Keyword-shaped titles/descriptions
- SEO-driven blog content
- Sitemap optimization
- Structured-data optimization
- Search ranking improvements
- Backlink strategy
- Google Search Console integration (guide in [`SEARCH_CONSOLE_GUIDE.md`](./SEARCH_CONSOLE_GUIDE.md))

## 2. Existing SEO that was intact at deferral
- `src/lib/seo.ts`: `SITE_URL`, `SITE`, `PUBLIC_ROUTES`, `DISALLOW`.
- `src/app/sitemap.ts` → `/sitemap.xml`.
- `src/app/robots.ts` → `/robots.txt` with AI-crawler allow rules + sitemap ref.
- Root `metadata` in `src/app/layout.tsx`: `metadataBase`, title template, OG /
  Twitter cards, icons, manifest.
- JSON-LD via `components/json-ld.tsx` (Organization/SoftwareApplication/FAQ).
- Canonical alternates on the homepage and content pages.
- Per-article cover image used as the browser-tab icon (blog).
- Branded favicon set (`public/brand/v3/*`).

## 3. Honest limitation
No ranking, traffic, or index-coverage claim is made. SEO performance is
unmeasured until real Search Console data exists (see the Search Console guide).
