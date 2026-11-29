# IgnisPayments — Final SEO Report

- **Date:** 2026-11-28
- **Round:** 3 — Advanced SEO, Technical Optimization & Search Engine Readiness
- **Repo:** `cryptopay/` (Next.js App Router + OpenNext on Cloudflare Workers)
- **Production deploy:** **Performed 2026-11-29** — version
  `6976cdda-32bf-4670-be49-abfad6673149` (after an additive production schema
  step). No production DB migration was destructive and no live financial
  operation was run. See `docs/deployment/DEPLOYMENT_VERIFICATION_2026-11-29.md`.

> Internal software evidence. **Not** a guarantee of rankings, traffic, or index
> coverage, and **not** a legal/security certification.

---

## 1. Verification gates

| Gate | Command | Result |
|---|---|---|
| Type checking | `npx tsc --noEmit` | **PASS** (exit 0) |
| Automated tests | `npm test` | **PASS - 17/17 files, 832 assertions** (831 at Round 6; 813 at Round 5; 729 at Round 4) |
| SEO regression | `npm run seo-test` | **PASS — 164 assertions** |
| Production build | `npm run build` | **PASS** — `/manifest.webmanifest`, `/robots.txt`, `/sitemap.xml` present; middleware builds |

No test was disabled, skipped, or weakened. The Round-2 baseline was 15 files /
523 assertions; Round 3 added `seo-test` and grew the others to **678**; the
2026-11-29 corrections round added 9 more SEO assertions → **687** (the
`seo-test` file alone is **164**).

---

## 2. What was implemented

**A. Central metadata (SEO-01).** New `src/lib/metadata.ts` `pageMetadata()`
builds each page's title, description, canonical and a *matching* per-page
Open Graph + Twitter card. Previously every page inherited the homepage's social
card from the root layout. All 13 public static pages + the homepage were
migrated.

**B. Indexability policy (SEO-02/03).** A single source of truth in
`src/lib/seo.ts`:
- `PUBLIC_ROUTES` → in `sitemap.xml`;
- `NOINDEX_ROUTES` → crawlable, `noindex` meta, excluded from sitemap;
- `DISALLOW` → robots.txt.
Login/signup are de-indexed via segment layouts; `/verify`, `/pay/{id}`,
`/link/{id}`, `/dashboard/*`, `/admin/*` and all legal drafts are `noindex`;
`/demo` (a transactional redirect) is now robots-disallowed.

**C. Sitemap & robots (SEO-04/05/12).** `sitemap.ts` and `robots.ts` are thin
routes over pure, testable builders. The sitemap uses a **stable `CONTENT_DATE`**
(no per-request `new Date()` freshness), lists every public route + each published
post, and excludes private/transactional/unreviewed paths. robots.txt allows AI
crawlers explicitly, references the sitemap, and honours a global
`SEO_NOINDEX=1` staging switch.

**D. Structured data (SEO-09).** `BreadcrumbList` added to article pages
(alongside the existing `BlogPosting`); `Organization`/`WebSite` via `siteSchema()`
(no address, no ratings); homepage `FAQPage` reuses the exact strings shown on the
page.

**E. Semantic HTML & linking (SEO-06/07).** `/docs` regained a `<main>` landmark
and a single `<h1>`. Verified one `<h1>` + one `<main>` on every public page.
`/about` and `/security` (previously orphans) are now footer-linked; all 30
internal links resolve.

**F. Content accuracy (SEO-10/11).** Homepage FAQ minimum invoice corrected to
`$0.10`. The NOWPayments comparison was corrected — attributed third-party claims,
minimums fixed to **$0.10 invoice / $1 withdrawal**, "not independently verified"
disclaimer added.

**G. Titles (SEO-08).** Generic titles ("About", "Security", "Support", "Status",
"Changelog", "Contact") replaced with descriptive, intent-shaped titles.

**H. Regression suite (SEO-13).** `scripts/seo-test.ts` guards every directive
above; registered in `run-tests.mjs` and `package.json` (`npm run seo-test`).
(The 2026-11-29 corrections round added favicon-consistency, minimum-amount and
`/verify`-crawlability assertions → **164**.)

---

## 3. Route & metadata inventory (final)

| Class | Count | Routes |
|---|---:|---|
| Indexable static | 13 | `/`, `/pricing`, `/docs`, `/blog`, `/currencies`, `/developers`, `/integrations`, `/security`, `/support`, `/about`, `/contact`, `/changelog`, `/status` |
| Indexable dynamic | 1 type | `/blog/{slug}` (published only) |
| Noindex (crawlable) | 17 | `/login`, `/signup`, `/verify`, 7 legal drafts, `/dashboard` + 7 children, `/pay/{id}`, `/link/{id}`, `/admin` + 4 |
| Disallowed (robots) | prefixes | `/api/`, `/dashboard`, `/admin`, `/pay/`, `/link/`, `/demo` |

Full matrix: [`ROUTE_INDEXABILITY_MATRIX.md`](./ROUTE_INDEXABILITY_MATRIX.md).

Metadata final state (all unique, canonical-matched, length-bounded):
`/` · `/pricing` · `/docs` · `/blog` · `/currencies` · `/developers` ·
`/integrations` · `/security` · `/support` · `/about` · `/contact` ·
`/changelog` · `/status` — see
[`CONTENT_QUALITY_AUDIT.md`](./CONTENT_QUALITY_AUDIT.md).

---

## 4. Rendering & performance (source-level)

| Route class | Rendering | Cache notes |
|---|---|---|
| Marketing pages | `○` static prerender | CDN-cacheable |
| `/blog`, `/blog/[slug]` | `ƒ` dynamic | Blog posts live in Supabase Storage |
| `/sitemap.xml` | `ƒ` dynamic | Must reflect newly published posts |
| `/robots.txt`, `/manifest.webmanifest` | static | — |

Shared First Load JS: **103 kB**. **No Lighthouse / Core Web Vitals number is
claimed** — no browser/Lighthouse runner exists in this environment. This is an
explicit limitation, reported as `SOURCE_LEVEL_ONLY`.

---

## 5. Accessibility (source-level)

Responsive breakpoints and landmarks reviewed by inspection; dashboard tables
already carry `scope`/`aria-label`; form labels are associated. **No formal WCAG
audit was run** (external, XR-10). Reported as `SOURCE_LEVEL_ONLY`.

---

## 6. Round-3 SEO scorecard (out of 100)

Deliberately conservative and reproducible from the repo. **Not 100.**

> **Arithmetic correction (post-review).** The first version of this table used
> stray maxima that summed to **110** while the header claimed `/100`, so "82/100"
> was not internally consistent. The weights below are re-normalised so the
> maxima sum to exactly **100**, and the per-dimension scores are kept at the same
> achievement ratio. The corrected, consistent total is **78/100**.

| Dimension | Max | Score | Basis / cap |
|---|---:|---:|---|
| Crawl & index control | 15 | 15 | robots + sitemap + noindex policy, all tested |
| On-page metadata | 15 | 14 | unique title/desc/canonical/OG per page |
| Structured data | 10 | 8 | Org/WebSite/FAQ/Breadcrumb/BlogPosting; no SearchAction/Product |
| Content quality & E-E-A-T | 15 | 13 | strong pages; legal drafts unindexable; no case studies |
| Internal linking & IA | 10 | 9 | no orphans; flat structure; article breadcrumbs |
| Mobile & accessibility | 8 | 6 | source-level only; no WCAG audit |
| Performance (CWV) | 8 | 5 | static prerender, but **unmeasured** |
| Canonical & i18n | 5 | 5 | single apex host; `hreflang` correctly N/A |
| Off-page authority | 8 | 2 | no backlink program (external) |
| Measurement & tooling | 6 | 1 | GSC not connected (external) |
| **Total** | **100** | **78** | baseline ≈ 55 (re-scaled) → **78** this round |

### Audit-category view (the 100-point audit scorecard)

| Category | Max | R2 | R3 | Basis |
|---|---:|---:|---:|---|
| SEO (technical readiness) | 5 | 4 | **5** | All in-code SEO deliverables IMPLEMENTED + VERIFIED by tests. |
| **Overall audit total** | **100** | **83** | **84** | Only the SEO category moved this round. |

The two views are consistent once the two denominators are kept separate: the
**code-controlled technical SEO surface is complete** (→ 5/5 in the audit
category), while the deeper, 100-point SEO scorecard stays at **78** because
off-page authority, backlinks and Search-Console measurement are external and
unstarted. The earlier "82" was an arithmetic slip (numerators over a 110-point
denominator mislabelled as `/100`); it is corrected here and not carried forward.

---

## 7. Explicit non-claims

- No ranking, traffic, or index-coverage promise.
- No "100/100", no "guaranteed #1", no fabricated stats.
- No invented company details, reviews, ratings, or partnerships.
- No claim that SEO is "done" in a business sense — outcomes need real GSC data.

## 8. Status summary

| Item | Status |
|---|---|
| Technical SEO implementation | **VERIFIED** |
| SEO regression suite | **VERIFIED (164 assertions)** |
| Build / tsc / full test suite | **VERIFIED** |
| Core Web Vitals — lab | **VERIFIED** (`docs/performance/LIGHTHOUSE_REPORT.md`; mobile + desktop, median of 3) |
| Core Web Vitals — field (INP / real users, CrUX) | **FIELD_DATA_UNAVAILABLE** (offline; no field data) |
| Search Console verification & sitemap submission | **EXTERNAL_REVIEW_REQUIRED** (manual, owner's account) |
| Backlinks / off-page authority | **EXTERNAL** (marketing, not code) |
| Legal pages indexable | **BLOCKED** on XR-05 legal review |
| Production deployment | **LIVE VERIFIED** — `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (2026-11-29) |

### 8.1 Round 5 note — denominators and what is measured

- The **SEO regression suite is 164 assertions** and stays at 164 this round (no
  assertion removed, none disabled). The **regression-assertion count (164)** and
  the **100-point SEO scorecard (78/100)** are *different denominators* and are
  never mixed: 164 asserts code-controlled behaviour; 78 scores SEO readiness
  including off-page factors that code cannot move.
- **Core Web Vitals are now lab-measured**, not "blocked": Round 4 added a real
  Lighthouse runner and Round 5 upgraded it to **mobile + desktop, median of 3
  runs** (`npm run lighthouse:multi`). This replaces the old "no browser runner"
  status. **Field/CrUX and INP remain `FIELD_DATA_UNAVAILABLE`** — a lab TBT/LCP
  number is not a field number and is never reported as one.
- External SEO items are unchanged: Search Console, backlinks and the legal
  review stay `EXTERNAL_REVIEW_REQUIRED`/`EXTERNAL`. **XR-10 (accessibility) and
  XR-05 (legal) remain open**.

## 9. Recommended next steps (outside this round)

1. Owner runs [`SEARCH_CONSOLE_GUIDE.md`](./SEARCH_CONSOLE_GUIDE.md) after an
   approved deploy, then submits `sitemap.xml` once.
2. ~~Run a Lighthouse/CWV pass from a real browser session~~ **Done (Round 4/5)** —
   see `docs/performance/LIGHTHOUSE_REPORT.md`. Remaining: collect **field/CrUX**
   data once the site has real traffic.
3. Complete the external legal review (XR-05); only then move the legal pages
   from `NOINDEX_ROUTES` to `PUBLIC_ROUTES`.
4. Start an off-page/backlink program (external marketing).

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — but post-Round-6, operator-approved
  deploys on 2026-11-29 shipped the legal content and the R-06 CAPTCHA fix.
- **Live version:** `d1ca9c51-dc8a-40d1-97db-e047b3666c65` (rollback `f82af645-41f5-476e-bcee-948138424199`).
- **Production DB:** not modified.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
