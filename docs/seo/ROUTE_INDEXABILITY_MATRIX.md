# IgnisPayments — Route Indexability Matrix

- **Date:** 2026-11-28 · **Round:** 3
- **Legend — policy:** `INDEX` (indexable, in sitemap) · `NOINDEX` (crawlable but
  `noindex` meta, not in sitemap) · `DISALLOW` (robots `Disallow`, never crawled).
- **Legend — status:** `BEFORE` = policy at the start of Round 3 · `AFTER` =
  policy now.

The single source of truth is `src/lib/seo.ts` (`PUBLIC_ROUTES`,
`NOINDEX_ROUTES`, `DISALLOW`). This document is generated from, and kept in sync
with, that file.

## 1. Indexable pages (in `sitemap.xml`)

| Route | Status | Type | Rationale |
|---|---|---|---|
| `/` | INDEX | static | Canonical landing page. |
| `/pricing` | INDEX | static | High commercial intent. |
| `/docs` | INDEX | static | Developer reference. |
| `/blog` | INDEX | static | Content hub. |
| `/currencies` | INDEX | static | Supported-assets list. |
| `/developers` | INDEX | static | Integration entry point. |
| `/integrations` | INDEX | static | Integration options. |
| `/security` | INDEX | static | Trust page. |
| `/support` | INDEX | static | Help center. |
| `/about` | INDEX | static | Company/positioning. |
| `/contact` | INDEX | static | Contact entry. |
| `/changelog` | INDEX | static | Release history. |
| `/status` | INDEX | static | Live service status. |
| `/blog/{slug}` | INDEX | dynamic | Per-article page, **published posts only**. |

## 2. Non-indexable but crawlable (`noindex` meta, not in sitemap)

| Route | Before | After | Mechanism |
|---|---|---|---|
| `/login` | INDEX | **NOINDEX** | `src/app/login/layout.tsx` |
| `/signup` | INDEX | **NOINDEX** | `src/app/signup/layout.tsx` |
| `/verify` | INDEX | **NOINDEX** | `src/app/verify/page.tsx` |
| `/privacy-policy` | INDEX | **NOINDEX** | page metadata (unreviewed draft) |
| `/terms-of-service` | INDEX | **NOINDEX** | page metadata (unreviewed draft) |
| `/refund-policy` | INDEX | **NOINDEX** | page metadata (unreviewed draft) |
| `/aml-policy` | INDEX | **NOINDEX** | page metadata (unreviewed draft) |
| `/acceptable-use-policy` | INDEX | **NOINDEX** | page metadata (unreviewed draft) |
| `/cookie-policy` | INDEX | **NOINDEX** | page metadata (unreviewed draft) |
| `/merchant-agreement` | INDEX | **NOINDEX** | page metadata (unreviewed draft) |
| `/dashboard` + children | INDEX | **NOINDEX** | `src/app/dashboard/layout.tsx` |
| `/admin` + children | NOINDEX | **NOINDEX** | per-route metadata (already noindex) |
| `/pay/{id}` | INDEX | **NOINDEX** | page metadata (transactional) |
| `/link/{id}` | INDEX | **NOINDEX** | page metadata (transactional) |

Why `noindex` instead of `Disallow` for these: a crawler that is **blocked** from
fetching a URL can never read the `noindex` directive, so `Disallow` alone would
leave the URL eligible to appear in results with no snippet. These pages stay
crawlable precisely so the de-index request can be read. They are still excluded
from the sitemap.

## 3. Disallowed in `robots.txt`

| Path | Disallow rule | Notes |
|---|---|---|
| `/api/*` | `/api/` | API surface — never a page. |
| `/dashboard*` | `/dashboard` | Authenticated merchant console. |
| `/admin*` | `/admin` | Operator console (404s unless configured). |
| `/pay/*` | `/pay/` | Per-invoice hosted checkout. |
| `/link/*` | `/link/` | Payment-link landing. |
| `/demo` | `/demo` | Mints a real nominal invoice then 302s into `/pay/`. |

## 4. Non-page routes & infrastructure

| Route | Behaviour | Policy |
|---|---|---|
| `/sitemap.xml` | XML sitemap (dynamic) | Public, referenced by robots. |
| `/robots.txt` | Crawl policy (dynamic) | Public. |
| `/manifest.webmanifest` | Web app manifest (`src/app/manifest.ts`) | Public. |
| `/openapi.json` | Static OpenAPI 3.0.3 spec | Public. |
| `/link/{id}/start` | Route handler → 302 | Covered by `/link/` disallow. |
| `/api/webhooks`, `/api/webhooks/test` | Route handlers | Covered by `/api/` disallow. |
| `/api/v1/*`, `/api/dashboard/*`, `/api/auth/*`, `/api/admin/*` | Route handlers | Covered by `/api/` disallow. |
| any unknown path | Branded `not-found.tsx`, **HTTP 404**, `robots: noindex` | Not indexable. |

## 5. Verification

`scripts/seo-test.ts` asserts, offline:

- every `PUBLIC_ROUTES` entry exists as a `page.tsx` with a unique title +
  description and a canonical path that matches the route;
- `sitemap.xml` includes every public route, excludes private/transactional
  prefixes and every `NOINDEX_ROUTES` entry, and never duplicates a URL;
- `robots.txt` disallows `/api/`, `/dashboard`, `/admin`, `/pay/`, `/link/`,
  `/demo`; does **not** disallow `/login`, `/signup` or `/verify` (so their
  `noindex` can be read); blocks everything when `SEO_NOINDEX=1`; and confirms no
  public informational route is ever disallowed;
- the private/unreviewed routes carry `index: false` (page or segment layout);
- article pages do **not** override the favicon with a cover image (the cover is
  used only for social metadata), so the brand badge is consistent site-wide;
- the documented minimums stay truthful: `MIN_INVOICE_USD = "0.1"` and
  `MIN_PAYOUT_USD = 1`, and the pricing page distinguishes them;
- no public metadata leaks secrets.

## 6. Conflict review (2026-11-29)

A deliberate read-only pass confirmed there is **no conflict** between the
`Disallow` set and the `noindex` set:

- **Public informational pages** (the 13 in §1) are **never** robots-disallowed,
  and all appear in the sitemap — asserted by the suite.
- **Private / authenticated pages** (`/dashboard*`, `/admin*`) are both
  robots-disallowed *and* `noindex`; `/pay/{id}`, `/link/{id}` likewise. This is
  defence-in-depth, not a conflict: disallow keeps crawlers out, `noindex` covers
  any direct fetch.
- **Auth flows** (`/login`, `/signup`, `/verify`) and the **7 unreviewed legal
  drafts** are intentionally **crawlable but `noindex`** — a blocked crawler can
  never read `noindex`, so disallowing them would leave them indexable-by-URL.
- **Authentication is unchanged** and remains server-side; robots.txt is a crawl
  directive, never access control.

Result at time of writing: **164 assertions, 0 failures** (see
[`FINAL_SEO_REPORT.md`](./FINAL_SEO_REPORT.md)).
