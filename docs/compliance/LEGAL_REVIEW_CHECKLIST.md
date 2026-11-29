# IgnisPayments — Legal Review Checklist

Status: **operator details published; qualified legal review still required.**
The policy pages under `src/app/*-policy`, `src/app/terms-of-service` and
`src/app/merchant-agreement` now carry the operator's published business details
(`src/lib/company.ts`) and no longer show a draft banner. They remain **`noindex`**
and absent from the sitemap until this checklist is completed by a qualified
legal professional; only then should they be indexed.

> Operator-supplied details now published: **IgnisPayments**, **Agra, India**,
> governing law **India**, support/contact **hello@ignispayments.in**, phone
> **9557825058**. Do not invent a registration number, tax ID, or any other
> detail that has not been provided and verified.

## 1. Business information to verify (published, pending evidence)
- [x] Operator / trading name — `IgnisPayments`
- [x] Registered / operating address — `Agra, India`
- [x] Governing jurisdiction / choice of law — `India` (courts at Agra, Uttar Pradesh)
- [x] Support and contact email — `hello@ignispayments.in`
- [x] Phone — `9557825058`
- [ ] Legal entity type and company registration / incorporation number
- [ ] Tax / GST / VAT identifier, if applicable
- [ ] Authorised signatory for agreements

## 2. Regulatory determinations required
- [ ] Determine whether a custodial crypto payment gateway requires registration
      in the operator's jurisdiction (e.g. FIU-IND VASP registration in India,
      or an EU/UK/US local equivalent).
- [ ] Determine money-transmission / payment-services licensing obligations.
- [ ] Determine sanctions-screening and reporting obligations.
- [ ] Determine consumer-protection and distance-selling obligations for
      merchants.
- [ ] Record the determination with a citation; do **not** claim registration
      until evidence exists.

## 3. Financial custody review (independent specialist required)
- [ ] Custody model documented (`docs/security/SECURITY_ARCHITECTURE.md`).
- [ ] Key management and signing policy reviewed (hot vs cold wallet).
- [ ] Fund segregation and reconciliation approach reviewed.
- [ ] Withdrawal authorisation and limits reviewed.
- [ ] AML transaction-monitoring tooling reviewed.

## 4. Privacy obligations
- [ ] Identify the applicable privacy regime (e.g. India DPDP Act, GDPR, CCPA).
- [ ] Confirm lawful bases and data-subject rights described in the privacy
      policy match that regime.
- [ ] Confirm retention periods and cross-border transfer positions.
- [ ] Confirm the cookie policy matches what is actually set (see
      `src/app/cookie-policy/page.tsx`).

## 5. Page-by-page publication gate
| Page | Content finalised | Reviewed | Indexable |
|---|---|---|---|
| Privacy Policy | yes | no | no |
| Terms of Service | yes | no | no |
| Refund & Cancellation Policy | yes | no | no |
| AML / KYC Policy | yes | no | no |
| Acceptable Use Policy | yes | no | no |
| Cookie Policy | yes | no | no |
| Merchant Agreement | yes | no | no |
| About (company info block) | yes | no | no |
| Contact (channels) | yes | no | no |
| Security page claims | yes | no | no |

## 6. Publication rules
1. Keep `src/lib/company.ts` as the single source of truth; if a detail changes,
   update the legal pages and this checklist together.
2. Legal pages stay `noindex` and out of the sitemap (`NOINDEX_ROUTES`) until
   review sign-off. To index them later, move the routes to `PUBLIC_ROUTES` and
   remove `robots: { index: false }` from each page in the same change.
3. Do not state or imply regulatory approval, licensing, or certification that
   has not been independently verified.
4. Do not advertise competitor comparisons, guaranteed rankings, or financial
   guarantees.
5. Keep the security page limited to practices that are evidenced in code.

## 7. Compliance-program reality check (AML / KYC)
The AML/KYC policy describes a compliance program: sanctions/PEP screening,
on-chain monitoring, enhanced due diligence and suspicious-activity reporting.
Before relying on or indexing that policy, the operator must confirm the
described operational controls (tooling, screening providers, escalation and
record-keeping) are actually in place. A policy that describes controls the
business does not operate would be a misleading claim.