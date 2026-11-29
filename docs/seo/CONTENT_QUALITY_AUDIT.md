# IgnisPayments — Content Quality Audit

- **Date:** 2026-11-28 · **Round:** 3
- **Scope:** Every indexable public page and every seeded article.
- **Method:** Source inspection — heading structure, unique metadata, factual
  accuracy against the code (`src/lib/pricing.ts`, `src/lib/settlement.ts`,
  `src/lib/currencies.ts`), and duplication/thin-content check. No fabricated
  word counts or readability scores.

## 1. Metadata coverage (final state)

Final `<title>` renders as `<base> · IgnisPayments` unless marked *absolute*.
Descriptions are unique per page and kept within ~120–160 characters.

| Route | Title (base) | Description intent | Length |
|---|---|---|---|
| `/` | IgnisPayments — Crypto Payment Gateway \| USDT & 18 Coins *(absolute)* | Brand + category + key differentiator | 154 (from `SITE.description`) |
| `/pricing` | Pricing — $0.01 flat fee + 0.5% swap | Transparent fee structure | 122 |
| `/docs` | REST API reference | Developer reference | 151 |
| `/blog` | Crypto Payments Blog | Content hub | 134 |
| `/currencies` | Supported cryptocurrencies | Asset coverage | 146 |
| `/developers` | Developer API docs | Build/integrate | 131 |
| `/integrations` | Integration options | Integration paths | 151 |
| `/security` | Security & on-chain protection | Trust / controls | 156 |
| `/support` | Help center & support | Support entry | 142 |
| `/about` | Custodial crypto payment gateway | Positioning | 129 |
| `/contact` | Contact & sales | Contact channels | 152 |
| `/changelog` | Product changelog | Release history | 138 |
| `/status` | System status | Live availability | 149 |

All entries pass the automated uniqueness + length + canonical-path checks in
`scripts/seo-test.ts`.

## 2. Page-level content review

| Route | Verdict | Notes |
|---|---|---|
| `/` | Strong | Full marketing page: hero, features, 18-coin grid, worked "how it works", FAQ (same strings drive `FAQPage` JSON-LD), CTAs. FAQ min-invoice figure corrected to `$0.10`. |
| `/pricing` | Strong | Fee model matches code exactly (flat $0.01, 0.5% swap, 0% USDT-BEP20, 5% withdrawal, $1 minimum) with worked examples and a FAQ. |
| `/docs` | Strong | Real endpoint reference; now has a proper `<main>` + single `<h1>` and a full `<h2>` outline (outline repaired in Phase 8). |
| `/currencies` | Good | All 18 assets from the single source of truth with glyphs. |
| `/developers` | Good | Auth, rate limits, webhook signing, error codes, single-live-env reality. |
| `/integrations` | Good | REST / hosted checkout / payment links / webhooks. |
| `/security` | Good | Honest controls list; no "unhackable"/"certified" claims. |
| `/support` | Strong | Searchable help center (12 factual articles). |
| `/about` | Good | Custodial model stated plainly; no invented entity details. |
| `/contact` | Honest | Channels labelled as placeholders pending verification. |
| `/changelog` | Good | Real release notes. |
| `/status` | Honest | Derived from real probes; shows "Unknown/insufficient data", never invented uptime. |
| `/blog` | Good | Post list with dates and reading time. |
| `/blog/{slug}` | Strong | Long-form articles; `BlogPosting` + `BreadcrumbList`; per-article cover icon. |

## 3. Article review (seeded content)

| Slug | Topic | Accuracy review |
|---|---|---|
| `how-to-accept-crypto-payments` | 2026 playbook | Code-consistent fee/settlement facts. |
| `usdt-bep20-vs-erc20` | Settlement networks | Neutral comparison; no fabricated network stats. |
| `crypto-payment-gateway-fees` | Fee model | Matches the shipped fee model + worked example. |
| `accept-bitcoin-ethereum-one-api` | Integration walkthrough | Uses real endpoints and the HMAC webhook flow. |
| `nowpayments-vs-ignispayments` | Competitor comparison | **Corrected:** third-party claims attributed as "not independently verified"; minimums fixed to $0.10 invoice / $1 withdrawal; a "confirm on the provider's own site" disclaimer added. |

## 4. Duplication & thin content

- **No page is a near-duplicate of another.** Each public route has a distinct
  purpose, heading structure and body copy.
- **No thin pages:** every indexable page has substantive, human-written copy.
  Legal pages (which are the shortest) are **excluded from the index** while
  unreviewed, so they cannot dilute quality signals.
- The shared nav/footer are identical site-wide by design (standard for a
  marketing site) and are **not** the primary content of any page.

## 5. Remaining content risks

| Risk | Status |
|---|---|
| Legal copy still `[... pending verification]` | Mitigated — drafts are `noindex`. Publication blocked on external legal review. |
| Competitor claims can change over time | Mitigated — attributed + disclaimer; dated 2026. |
| No case studies / testimonials | Deliberately absent — no real customers to cite; fabricating them is forbidden. |
| Single author byline on articles | Acceptable; byline is the organisation, consistent with the product's stage. |
