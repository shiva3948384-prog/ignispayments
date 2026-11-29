# Legal Content Update — 2026-11-29

## What changed

The seven public policy pages and the merchant agreement were rewritten with the
operator's published business details and finalized, cross-consistent copy.

Published details:

- Operator / trading name: **IgnisPayments**
- Address: **Agra, India**
- Governing law: **India**; exclusive jurisdiction: competent courts at
  **Agra, Uttar Pradesh, India**
- Support and contact email: **hello@ignispayments.in**
- Phone: **9557825058**

Code changes:

- `src/lib/company.ts` — real details; `isPlaceholder: false`;
  `LEGAL_DRAFT_NOTICE` removed.
- `src/components/content.tsx` — draft banner removed from `LegalDoc`.
- All seven policy pages — finalized copy; metadata no longer describes the
  pages as drafts.
- Privacy — data categories, five-year retention, grievance/data-protection
  contact, and an explicit no-sale / no-ad-tracker statement.
- Terms — fees ($0.01 + 0.5% swap + 5% withdrawal), $0.10 invoice / $1
  withdrawal, three-month liability cap, and the India governing-law clause.
- Refund — requested → processing → paid/failed lifecycle; non-recoverable gas;
  no chargebacks.
- AML/KYC — CDD + EDD, sanctions/PEP screening, on-chain monitoring, freezing
  and reporting; the self-undermining "does not make the platform compliant"
  text was removed and replaced with an honest "not a licence representation"
  clause.
- Acceptable Use — concrete prohibited list and restricted-category approval
  list.
- Cookie — `cp_admin` removed from the public table (only `cp_session` and
  `cp_signed_in` are listed).
- Merchant Agreement — aligned with the Terms on fees, settlement, refunds,
  indemnity, liability and governing law.
- `about`, `contact`, `security` — stale placeholder notices removed or replaced
  with the published details.

## What did NOT change

- The pages remain **`noindex`** and excluded from the sitemap
  (`NOINDEX_ROUTES`); the SEO and browser tests still assert this. Indexing is a
  separate decision gated on legal review.
- No architecture, pricing, business rules or security claims were changed.
- No deployment.

## Still required

- Qualified legal review (XR-05 legal, XR-06 privacy) of the finalized copy for the operating
  jurisdiction, in particular the AML/licensing and consumer-law positions.
- Before indexing: move the legal routes from `NOINDEX_ROUTES` to
  `PUBLIC_ROUTES` and remove `robots: { index: false }` from each page in the
  same change.
- The AML/KYC policy states a compliance program (screening, monitoring). The
  operator must confirm those controls are actually operated before relying on
  or indexing the policy.

## Verification (this change)

- `npm run typecheck` — pass
- `npm test` — 17/17 files pass (offline total 831; security 46, seo 164)
- `npm run build` — pass
- `npm run e2e:browser` — 218/218
- `npm run postgres-test` — 52/52
- `npm run ratelimit-http-test` — 25/25
- `npm run ratelimit-pg-test` — 24/24
- Lighthouse not re-run (content-only change; no performance surface touched).

## Deployment Status

- **Deployed this round?** **YES** — deployed with explicit operator approval via the gated `cf:deploy` path.
- **Live version:** `f82af645-41f5-476e-bcee-948138424199`.
- **Previous / rollback version:** `6976cdda-32bf-4670-be49-abfad6673149`.
- **Production DB / funds:** no migration run; no fund, withdrawal, refund or settlement action performed.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.