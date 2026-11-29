# IgnisPayments — Trust & Content Review (SEO)

- **Date:** 2026-11-28 · **Round:** 3
- **Purpose:** Confirm that the search-facing content builds trust **honestly** —
  no fabrication, no unsupported claims — and record what must stay out of the
  index until an external reviewer signs it off.

## 1. E-E-A-T posture

| Signal | Position |
|---|---|
| **Experience** | Content is written from the actual product: real endpoints, real fee model, real settlement rail (USDT-BEP20). No invented use-cases. |
| **Expertise** | Developer docs, webhook signing, error-code table reflect the shipped API. |
| **Authoritativeness** | No fake authority markers. No "trusted by N merchants", no awards, no press logos, no partner badges. |
| **Trust** | Custodial model disclosed plainly; fees published; undisclosed placeholders labelled as pending; no uptime guarantee. |

## 2. Explicit non-claims (enforced)

The site does **not** claim, and the code does not emit:

- "unhackable", "bank-grade", "certified", "audited", "ISO/SOC compliant";
- guaranteed rankings, income, or uptime;
- merchant counts, transaction volumes, or processing totals;
- customer testimonials, star ratings, or review counts;
- partnerships, integrations-with-logos it does not have, or awards.

`scripts/seo-test.ts` asserts the site JSON-LD contains **no**
`aggregateRating`/`ratingValue`/`reviewCount` and **no** invented
`postalAddress`/`streetAddress`.

## 3. Structured data — honest by construction

| Type | Where | Honesty constraints |
|---|---|---|
| `Organization` / `WebSite` | root layout (`siteSchema()`) | Only name, url, logo, description, slogan, `areaServed: Worldwide`, `knowsAbout`. **No** address, phone, tax id, or rating. |
| `SoftwareApplication` | homepage | Describes the gateway; no fabricated rating. |
| `FAQPage` | homepage | The JSON-LD strings are the **same strings shown on the page** — no hidden/extra Q&A. |
| `BreadcrumbList` | article pages | Built from real navigable links. |
| `BlogPosting` | article pages | Real dates, real author (organisation), real cover image. |

## 4. Legal & compliance trust

- Seven policy pages + a merchant agreement now carry the operator's **published
  details** (IgnisPayments, Agra, India; `hello@ignispayments.in`; phone
  `9557825058`) from `src/lib/company.ts` (`isPlaceholder: false`) — no bracketed
  placeholders remain.
- **These pages are `noindex`** and excluded from the sitemap while unreviewed, so
  unreviewed legal text never enters the search index. They remain *crawlable* so
  a crawler can read the `noindex`.
- Publication to the index is gated on
  `docs/compliance/LEGAL_REVIEW_CHECKLIST.md` and the external legal review
  (XR-05). The code will not invent entity, registration, address, phone, or
  support-inbox details.

## 5. Third-party / comparative content

- The **NOWPayments vs IgnisPayments** article was reviewed and corrected:
  - third-party facts are **attributed** and marked "not independently verified";
  - an instruction to confirm details on the provider's own site was added;
  - minimum amounts were corrected to **$0.10** invoice / **$1** withdrawal.
- No other comparative or disparaging claims exist on the site.

## 6. Status page truthfulness

- `/status` derives state from the real `/api/health` and `/api/v1/status`
  probes. When there is not enough data it prints "Unknown" /
  `INSUFFICIENT_DATA`, never a made-up uptime percentage.

## 7. Search-exclusion of sensitive surfaces

- Dashboard, admin, checkout (`/pay/*`), payment links (`/link/*`), the demo
  invoice endpoint (`/demo`) and the API are excluded (robots `Disallow` +
  `noindex` where applicable).
- **robots.txt is not treated as access control.** Authentication/authorization on
  the server remain the real protection; de-indexing is only about search.

## 8. Items that remain `EXTERNAL_REVIEW_REQUIRED`

| Ref | Item | Why it blocks |
|---|---|---|
| XR-05 | Legal/regulatory classification + policy sign-off | Only a qualified reviewer can approve; until then legal pages stay `noindex`. |
| XR-02 | Custody of funds & segregation review | Nothing money-movement-related may be claimed as safe. |
| XR-03 | Key management (KMS/HSM), hot/cold split | Custodial key handling has had no independent review. |
| XR-06 | Privacy / data-protection confirmation | Retention/cross-border statements cannot be finalised without counsel. |
| XR-05 (input) | Legal classification needs real business details | The operator must supply a verified entity, registration number, address and support contact; the code will not invent them. Feeds the XR-05 determination. |
| XR-07 | AML / KYC program | Whether AML/KYC obligations apply is a regulatory question; confirm the policy's controls are actually operated. |
| — | Real ranking/traffic outcomes | Require real Search Console data (see [`SEARCH_CONSOLE_GUIDE.md`](./SEARCH_CONSOLE_GUIDE.md)). |
