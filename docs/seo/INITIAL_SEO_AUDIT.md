# IgnisPayments — Initial SEO Audit

- **Date:** 2026-11-28
- **Round:** 3 — Advanced SEO, Technical Optimization & Search Engine Readiness
- **Scope:** The whole public, indexable surface of `https://ignispayments.in`
  (Next.js App Router on Cloudflare Workers via OpenNext).
- **Method:** Static inspection of the repository, the pure SEO builders
  (`src/lib/seo.ts`, `src/lib/metadata.ts`), the route tree, and the offline test
  suite. No live crawl tool, Lighthouse, or Search Console account was used (see
  "Environment limitations").
- **Production deploy:** **None.** This audit changes code and docs only.

> This is internal software evidence, not a guarantee of rankings or traffic. All
> numeric scores below are reproducible from the repository, not measured
> SERP positions.

---

## 1. Environment limitations (read first)

- No headless browser / Lighthouse / Playwright was available, so **no Core Web
  Vitals field or lab score is claimed**. Performance and accessibility are
  reviewed at the source level only and reported as `SOURCE_LEVEL_ONLY`.
- No Google Search Console access was used. Index coverage is described from the
  code's own directives (canonical, robots, sitemap, noindex), not from Google.
- No backlinks, traffic, or ranking data were fabricated.

---

## 2. What the initial audit found

### 2.1 Strengths already present (kept, not rebuilt)

| Area | Finding |
|---|---|
| Canonical domain | A single `SITE_URL` constant drives every canonical, sitemap URL and JSON-LD `@id`. |
| Sitemap & robots | `sitemap.ts` / `robots.ts` existed and built as dynamic routes; robots already referenced the sitemap and allowed AI crawlers. |
| Structured data | Org / WebSite / SoftwareApplication / FAQ JSON-LD present; emitted via `JsonLd`. |
| Branding assets | 1200×630 OG card, full favicon set, per-article cover-as-favicon. |
| Security headers | Full header set incl. HSTS, `X-Frame-Options: DENY`, restrictive CSP. |
| Static rendering | Most marketing pages prerender (`○`) and are CDN-cacheable. |

### 2.2 Findings, by severity

**HIGH**

| Ref | Finding | Why it mattered |
|---|---|---|
| SEO-01 | Every page inherited the **root layout's Open Graph block**, so all URLs advertised the *homepage's* social card and OG title. | Broken social sharing + duplicate-signal noise for every non-home route. |
| SEO-02 | **Unreviewed legal drafts were indexable** (`/privacy-policy`, `/terms-of-service`, `/refund-policy`, `/aml-policy`, `/acceptable-use-policy`, `/cookie-policy`, `/merchant-agreement`) with placeholder company fields. | Indexing un-reviewed legal text with `[... pending verification]` placeholders is a trust and compliance risk. |
| SEO-03 | **Transactional / private routes were not consistently de-indexed** as a single policy (`/verify`, `/pay/[id]`, `/link/[id]`, `/dashboard/*`). | Checkout and account URLs could leak into the index. |
| SEO-04 | The sitemap used a **per-request `new Date()`** as `lastModified`. | A "changed just now" timestamp on every request is a fake freshness signal. |

**MEDIUM**

| Ref | Finding | Why it mattered |
|---|---|---|
| SEO-05 | Several **live public pages were missing from `PUBLIC_ROUTES`**, so most of the site was absent from `sitemap.xml`. | Poor discovery of the marketing surface. |
| SEO-06 | `/about` and `/security` were **orphan pages** (no inbound internal link). | Crawlers reach pages through links; orphans get crawled late or not at all. |
| SEO-07 | `/docs` had **no `<main>` landmark and no `<h1>`** (jumped straight into `<h2>` sections). | Broken document outline / heading hierarchy. |
| SEO-08 | Titles were **terse and generic** ("About", "Security", "Support", "Status", "Changelog", "Contact"). | Weak relevance signal and poor SERP click-through. |
| SEO-09 | No `BreadcrumbList` on articles. | Lost rich-result opportunity and weaker internal context. |
| SEO-10 | Competitor article (**NOWPayments vs IgnisPayments**) carried **unsupported third-party claims** and wrong minimums ($0.10 invoice / $1 withdrawal stated incorrectly). | Accuracy / E-E-A-T risk; could read as disparagement. |

**LOW**

| Ref | Finding | Why it mattered |
|---|---|---|
| SEO-11 | Homepage FAQ stated a wrong minimum invoice figure. | Inconsistent, factual error visible to crawlers and users. |
| SEO-12 | No global staging/preview **de-index switch**. | A preview copy could be indexable. |
| SEO-13 | No automated SEO regression test. | Future edits could silently break canonicals / noindex / sitemap. |

### 2.3 Route indexability, before the fix

A full route-by-route matrix (before → after) is in
[`ROUTE_INDEXABILITY_MATRIX.md`](./ROUTE_INDEXABILITY_MATRIX.md). Summary:
`robots.txt` was reasonable, but the **`noindex` policy was inconsistent** and
legal drafts were crawlable *and* indexable.

---

## 3. Prioritisation

1. Fix the shared-OG bug with a central `pageMetadata()` helper (SEO-01).
2. Make noindex a single, tested policy for private + unreviewed routes (SEO-02, SEO-03).
3. Stabilise the sitemap and add every public route (SEO-04, SEO-05).
4. Repair document outline and internal linking (SEO-06, SEO-07).
5. Improve titles/descriptions and add breadcrumbs (SEO-08, SEO-09).
6. Correct content accuracy (SEO-10, SEO-11).
7. Add a staging switch and a regression suite (SEO-12, SEO-13).

The implementation plan that followed is in
[`SEO_IMPLEMENTATION_PLAN.md`](./SEO_IMPLEMENTATION_PLAN.md).
