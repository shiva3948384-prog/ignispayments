# External Review Register

Status: **open register — nothing in this document is resolved by the
engineering program.** Every row is a review that must be performed by a
qualified **independent** party (auditor, lawyer, or security specialist). Code
changes on this side can *prepare* for a review and *evidence* readiness, but
cannot *grant* it.

Do not mark any row `RESOLVED` on the basis of internal testing. Allowed status
values: `EXTERNAL_REVIEW_REQUIRED`, `EXTERNAL_REVIEW_SCHEDULED`,
`EXTERNAL_REVIEW_COMPLETE`, `PARTIALLY_RESOLVED`, `BLOCKED`.

> **Round 4 status (2026-11-29): unchanged.** The round added real browser E2E,
> real-PostgreSQL and Lighthouse evidence. That evidence *strengthens the
> preparation* for these reviews and is linked from the Round-4 final report, but
> it **cannot grant** any review. Every row below stays open.
>
> **Round 5 status (2026-11-29): unchanged — still open.** Round 5 added more
> internal evidence (HTTP-level rate-limit proof, isolated zod-4 / Prisma-7
> compatibility experiments, baseline stamping + drift detection, expanded
> redaction, `role="alert"` form announcements). None of it grants an external
> review. Every row below remains `EXTERNAL_REVIEW_REQUIRED`.
>
> **Follow-up (2026-11-29): unchanged — still open.** The legal pages now carry
> the operator's published details and the R-06 CAPTCHA once-only gap was closed
> in code, but **no external review has been granted**. Every row below remains
> `EXTERNAL_REVIEW_REQUIRED`.
>
> **Part 1 proposal (2026-11-29): new gate XR-12.** A *proposed* transparent
> payments model (non-custodial/hybrid, tiered fees, cross-chain auto-swaps,
> mass payouts) has been staged **in isolation** — design, a tested fee engine
> and a proposed schema — and is **not wired, not migrated, not deployed**. It
> adds XR-12 and does not change any existing row.
>
> **Part 1B proposal (2026-11-29): XR-12 scope widened.** The Mass Payouts API,
> the queue/worker (BullMQ + Redis), the hot-wallet payout execution (EVM nonce
> manager, Tron energy, ChangeNOW Payout API) and the HMAC-SHA512 signed webhook
> engine are staged **in isolation** the same way — tested offline, **not wired,
> not migrated, not deployed**. No row is resolved; XR-12 now also covers payout
> signing/nonce safety and webhook signing.
>
> **Part 3 proposal (2026-11-29): new gate XR-13.** Two Solidity routers
> (`PaymentFeeSplitter`, `BatchPayoutRouter`) and a ChangeNOW v2 + 1inch
> cross-chain swap service are staged **in isolation** — compiled with
> `solc 0.8.20`, tested with a local Hardhat suite (**18 passing**) and a
> hermetic swap suite (**78 assertions**), **not audited, not deployed, not
> wired**. No row is resolved; XR-13 now covers smart-contract / on-chain
> settlement review.

Owner column: who must commission/own the review (not who performs it).

| ID | Area | Why it needs an independent review | Engineering state (prep done) | Owner | Status |
|---|---|---|---|---|---|
| XR-01 | Accounting integrity / double-entry ledger | FIND-LEDGER-01: the balance model is a derived ledger (balances computed from payment/withdrawal rows), not an append-only double-entry journal. Reconciliation, period close, and tamper-evidence cannot be certified internally. | Documented in `SECURITY_ARCHITECTURE.md`; append-only ledger proposed, not implemented | Finance lead + external accountant | EXTERNAL_REVIEW_REQUIRED |
| XR-02 | Custody of funds & segregation | IgnisPayments is **custodial**: buyer deposits consolidate to an operator payout address. Segregation of merchant funds vs operator funds, and whether the custody model is disclosed correctly, need legal + financial review. | Public claims now custodial-consistent; `RISK_REGISTER` R-01/R-03 | Legal counsel + financial auditor | EXTERNAL_REVIEW_REQUIRED |
| XR-03 | Key management (KMS/HSM), hot/cold split | Whether hot-wallet signing keys live in an adequate KMS/HSM, and the hot/cold threshold, must be validated by a security specialist against real infrastructure. | Custodial architecture documented; no live key review performed | Security specialist | EXTERNAL_REVIEW_REQUIRED |
| XR-04 | Reconciliation & settlement proof | Merchant-credited amounts must reconcile to on-chain deposits; the reconciliation runbook has not been independently executed against real data. | Fee math centralized and unit-tested; runbook in `INCIDENT_RESPONSE.md` | External accountant | EXTERNAL_REVIEW_REQUIRED |
| XR-05 | Legal classification of the service | Whether the product is a payment processor, money transmitter, or VASP in each operating jurisdiction is a legal determination. | Finalized policy copy with the operator's published details (`src/lib/company.ts`); pages remain `noindex`; `LEGAL_REVIEW_CHECKLIST.md` is the review pack | Legal counsel | EXTERNAL_REVIEW_REQUIRED |
| XR-06 | Privacy / data-protection (GDPR/DPDP) | Lawful basis, retention, and cross-border transfer for merchant and buyer data need a privacy counsel review. | Privacy policy finalized (categories, 5-year retention, grievance contact); data-map still to be produced | Legal counsel / DPO | EXTERNAL_REVIEW_REQUIRED |
| XR-07 | AML / KYC program | Whether AML/KYC obligations apply and whether the implemented controls are sufficient is a regulatory question. | AML/KYC policy drafted; the screening/monitoring controls it describes must be confirmed as actually operated | Compliance officer | EXTERNAL_REVIEW_REQUIRED |
| XR-08 | Penetration test / adversarial security review | Automated tests cover primitives; a black-box pen-test of auth, session, refund, and withdrawal flows is still required. | Hardening shipped (2FA, revocable sessions, CSRF, CSP, rate limiting, logging) | Security firm | EXTERNAL_REVIEW_REQUIRED |
| XR-09 | Smart-contract / on-chain settlement review | Token movements (sweeps, gas, refunds, swaps) should be reviewed by a chain-security reviewer before scaling volume. | Deterministic tests only; no live review | Blockchain security reviewer | EXTERNAL_REVIEW_REQUIRED |
| XR-10 | Accessibility conformance (WCAG 2.2 AA) | Semantic fixes were applied, but conformance against a formal audit (screen reader, contrast, keyboard) has not been verified by a specialist. | Tables labelled, form labels associated, focus-visible styles; Round 4 automated axe/Lighthouse/heading-order evidence; see `docs/accessibility/ACCESSIBILITY_REPORT.md` | Accessibility auditor | EXTERNAL_REVIEW_REQUIRED |
| XR-11 | Custom authentication & session stack | The login, session, TOTP 2FA, recovery-code and CSRF implementation is bespoke; primitives are tested but the design has had no independent security assessment. | `scripts/auth-test.ts` (57 assertions), revocable sessions, hashed recovery codes; `docs/security/SECURITY_ARCHITECTURE.md` | Security firm | EXTERNAL_REVIEW_REQUIRED |
| XR-12 | Transparent payments model (non-custodial/hybrid, tiered fees, cross-chain swaps, **mass payouts, HMAC-signed webhooks, hot-wallet payout signing**) | The proposed Part 1/1B model changes custody semantics, introduces fee tiers (0% to ₹5L/mo then 0.30%; Pro ₹699/mo at 0.30%), and adds cross-chain auto-swaps, mass payouts that **sign and broadcast from a hot wallet** (EVM nonce management, Tron energy, ChangeNOW Payout API), and NOWPayments-compatible HMAC-SHA512 webhooks. Whether the disclosure is honest, the custody/refund flows are safe, the payout signing/nonce model cannot double-spend, and the fee/custody model is compliant is a specialist + legal determination — it cannot be self-certified. | Design + hermetic tests + proposed schema staged **in isolation**: `docs/architecture/PART1_TRANSPARENT_PAYMENTS.md`, `docs/architecture/PART1B_MASS_PAYOUTS_AND_WEBHOOKS.md`, `src/lib/fee/`, `src/lib/payouts/`, `src/lib/webhooks/`, `prisma/proposed/transparent-payments.prisma`, `scripts/fee-engine-test.ts` (80), `scripts/payouts-test.ts` (171). **Not wired, not migrated, not deployed.** | Finance lead + legal counsel + blockchain security reviewer | EXTERNAL_REVIEW_REQUIRED |
| XR-13 | Smart contracts & on-chain settlement (`PaymentFeeSplitter`, `BatchPayoutRouter`, cross-chain swap routing) | Two new Solidity routers split pay-ins and batch payouts **on-chain** and route fees to an admin wallet; a ChangeNOW v2 + 1inch service prices 350+ swaps. Whether the contracts are free of fund-loss/reentrancy/signature-replay defects, whether the EIP-712 authorization model is safe, whether the fee math and event accounting are correct, and whether the swap fee separation is honest are on-chain-security and financial determinations — local tests cannot certify them. | **PROPOSED · UNAUDITED · NOT DEPLOYED.** `contracts/proposed/` (solc 0.8.20, OZ 5.0.2, Hardhat tests **18 passing**), `src/lib/swap/swapRouter.service.ts` (hermetic **78 assertions**), `docs/architecture/PART3_CONTRACTS_AND_CROSSCHAIN_SWAP.md`. **Not audited, not wired, not deployed.** | Blockchain security auditor + finance lead | EXTERNAL_REVIEW_REQUIRED |

## Notes

- These reviews gate a production release alongside the engineering checklist.
  See `docs/deployment/RELEASE_CHECKLIST.md`.
- Owner organizations are placeholders until the operator appoints them.
- Status changes here must cite an external artefact (report, letter, ticket),
  never an internal test result.

---

## Deployment Status

- **Deployed this round?** **YES** — Part 1B + Part 3 code deployed **inert**
  (no route wired, no activation, no keys). No review status changed; XR-12/XR-13
  stay `EXTERNAL_REVIEW_REQUIRED`.
- **Live version:** `6b4404e3-cc7f-49fd-ac18-e6473a5b9f1b` (rollback
  `046d6e57-e9e2-4ecd-b978-74cb78f91a96`).
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
