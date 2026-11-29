# IgnisPayments â€” Google Search Console Readiness Guide

- **Date:** 2026-11-28 Â· **Round:** 3
- **Nature:** **Manual, external operation.** Nothing in this guide runs from the
  repository or during a deploy. It requires the site owner's Google account and
  a live production deploy.

> Do **not** submit the sitemap as part of a code release. Sitemap submission and
> re-indexing are deliberate, human actions taken here when marketing is ready.

## 0. Prerequisites

- Production is deployed and serving `https://ignispayments.in`.
- `GET /robots.txt` returns the production rules (not the staging `Disallow: /`).
- `GET /sitemap.xml` returns valid XML.
- `SEO_NOINDEX` is **not** set to `1` in the production Worker env.

The code already provides everything GSC needs:

| Requirement | Provided by |
|---|---|
| A crawlable `robots.txt` | `src/app/robots.ts` â†’ `robotsConfig()` |
| A sitemap | `src/app/sitemap.ts` â†’ `sitemapEntries()` |
| Self-referencing canonicals | `pageMetadata()` `alternates.canonical` |
| `noindex` on private/unreviewed routes | route/layout metadata |
| Structured data | `siteSchema()`, `breadcrumbSchema()`, `BlogPosting`, `FAQPage` |

## 1. Add the property

1. Search Console â†’ **Add property** â†’ **Domain** property â†’
   `ignispayments.in`.
2. Verify by **DNS TXT record** (recommended for a domain property; covers
   `www`, apex, and all subdomains and protocols).
   - Alternative: a **URL-prefix** property for `https://ignispayments.in/` with
     an HTML-file or meta-tag verification. If a meta tag is used, it must be
     rendered in `<head>` on the homepage â€” keep it out of the repo unless the
     owner wants it committed.
3. Confirm verification succeeds.

## 2. Submit the sitemap (once)

1. GSC â†’ **Sitemaps** â†’ enter `sitemap.xml` â†’ **Submit**.
2. Expect the discovered-URL count to match: the 13 static public pages + one URL
   per **published** blog post.

## 3. Validate the key URLs

Use **URL Inspection** on each of these and confirm **"URL is on Google"**
candidates are correct and **"Indexing allowed"**:

- `https://ignispayments.in/`
- `/pricing`, `/docs`, `/currencies`, `/developers`, `/integrations`, `/security`,
  `/support`, `/about`, `/contact`, `/changelog`, `/status`, `/blog`

And confirm these are **NOT** indexable:

- `/login`, `/signup`, `/verify`
- each legal draft (`/privacy-policy`, `/terms-of-service`, â€¦)
- `/dashboard`, `/admin`, `/pay/{id}`, `/link/{id}`, `/demo`

## 4. Rich-results checks

GSC â†’ **Enhancements**. Expect:

| Report | Expectation |
|---|---|
| Breadcrumbs | Article pages eligible (BreadcrumbList). |
| FAQ | Homepage eligible (FAQPage). |
| Articles | Published posts eligible (BlogPosting). |
| Sitelinks searchbox | Optional; only if a WebSite `SearchAction` is added (not currently). |

## 5. Performance & indexing monitoring

- **Pages** report: watch "Discovered â€” currently not indexed" and
  "Crawled â€” currently not indexed"; a new site takes weeks to settle.
- **Core Web Vitals** report: will populate only from **real field data** once
  the site has traffic. Until then, no CWV score is claimed anywhere.
- **Links** report: monitor internal link health.

## 6. Ongoing hygiene (no code required)

- Re-submit the sitemap only when public URLs change (new pages / removed pages).
- After publishing a new article, use URL Inspection â†’ **Request indexing**.
- Never mark legal pages indexable before the external legal review is complete.

## 7. Explicit non-promises

- This guide does **not** guarantee indexing, ranking, or traffic.
- No ranking is measured or claimed by the repository; only real GSC data can
  measure outcomes.
