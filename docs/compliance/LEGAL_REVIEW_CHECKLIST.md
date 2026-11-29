# IgnisPayments — Legal Review Checklist

Status: **draft / pending qualified review**. None of the policy pages under
`src/app/*-policy`, `src/app/terms-of-service` or `src/app/merchant-agreement`
may be treated as final, published law until this checklist is completed by a
qualified legal professional.

> Do not invent or publish any company name, registration number, address, tax
> ID, phone number or support inbox. Placeholders live in `src/lib/company.ts`
> and render as bracketed text on the pages on purpose.

## 1. Business information to verify (currently placeholders)
- [ ] Legal entity name and type
- [ ] Company registration / incorporation number
- [ ] Registered address and (if different) operating address
- [ ] Governing jurisdiction / choice of law
- [ ] Verified support email and (if offered) phone number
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
| Page | Draft exists | Reviewed | Publishable |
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
1. Replace every placeholder in `src/lib/company.ts` with verified information.
2. Flip `COMPANY.isPlaceholder` to `false` and remove the draft banners
   (`LEGAL_DRAFT_NOTICE`) **only** after review sign-off.
3. Do not state or imply regulatory approval, licensing or certification that
   has not been independently verified.
4. Do not advertise competitor comparisons, guaranteed rankings, or financial
   guarantees.
5. Keep the security page limited to practices that are evidenced in code.
