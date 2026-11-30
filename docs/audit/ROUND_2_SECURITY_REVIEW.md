# Round 2 — Security Review

Offline. No network, no DB, no funds. This review re-checks the security surface
touched by the financial work and records what is verified, what is broken, and
what remains unverified.

Coverage that ran: `scripts/security-test.ts` (46 assertions), `scripts/contract-test.ts`
(18) — both part of `npm test`. Webhook end-to-end (`scripts/webhook-test.ts`) was
**NOT RUN** (needs a database).

---

## 1. Webhook security

Live implementation: `src/lib/webhooks.ts`.

| Property | Status | Evidence |
|---|---|---|
| Signature scheme | `sha256=<hmac_sha256(rawBody, webhookSecret)>` | `webhooks.ts:6, :112` |
| Constant-time compare | yes (`verifySignature`) | `webhooks.ts:125-127` |
| Tampered body rejected | yes | `webhook-test.ts:124` |
| Wrong secret rejected | yes | `webhook-test.ts:176` |
| Per-merchant secret | generated & stored per merchant | `ensureWebhookSecret` `:50` |
| **Replay window / timestamp tolerance** | **not evidenced** | no timestamp/nonce in the signature |
| **Ordering guarantee** | **not evidenced** | deliveries are at-least-once via retry |
| Redaction in logs | API keys / IPs masked | `maskApiKey`, `maskIpForLog`; `security-test.ts` |

**Findings:**
- The signature is correct and constant-time.
- There is **no freshness check**: an attacker who captures a valid signed body
  can replay it indefinitely. A `t=<unix>` component inside the signed string,
  plus a tolerance window, should be added before activation.
- Deliveries are at-least-once, so consumers must be idempotent; the payload
  must carry an event id for de-duplication (verify before activation).
- Secrets are per-merchant and never logged in clear.

## 2. Checkout / payment detection

- Deposit detection still runs on the Node watcher / GitHub Actions, not the edge
  worker (`worker.ts` header, `ROUND_2_WORKER_COVERAGE.md`).
- The edge cron does **not** detect deposits but **does** consolidate/swap/pay —
  the corrected F-18 header is the security-relevant fix here: no implementer
  should believe the cron is inert.
- Decimal/min-max/memo handling is rows-driven (`ROUND_2_CURRENCY_MATRIX.md`);
  memo-requiring assets (XRP, TON) must collect a tag or funds are lost.

## 3. Smart-contract limitations (UNAUDITED)

Contracts live in `contracts/proposed/` (Hardhat + ethers). They are **proposed,
not deployed, not audited**.

```
BatchPayoutRouter  — 8 tests
PaymentFeeSplitter — 10 tests
18 passing (2s)
```

What the 18 tests cover: expected defaults; paying many ERC-20 recipients and
routing the flat fee; native payouts with exact funding; authorized relayer with
a merchant-signed batch; **rejecting a non-relayer / forged signature**; array
shape/size validation; owner-only token rescue; pausability; atomic 99.70/0.30
split with **fee rounded up, no dust**; 100% merchant for a signed Free-Tier
payment; **expired** and **wrong-key** Free-Tier authorizations; gateway-fee cap
and owner-only admin.

**Limitations (explicit):**
- **UNAUDITED.** 18 unit tests are not an audit. No formal verification, no
  adversarial review, no economic analysis.
- No reentrancy test against a malicious recipient/fee splitter beyond
  `ReentrancyGuard` usage.
- Upgrade/ownership, key management and incident response are out of scope.
- **No contract is deployed; none should be deployed** under this audit.

## 4. Frontend / pricing copy consistency

The public pricing copy must match the **selected** policy, not the legacy live
values. Required before activation:
- Free: ₹0 setup / ₹0 monthly, 0% to ₹5,00,000 then 0.30% on the excess.
- Pro: 0.30% + ₹699/mo — **PROVISIONAL**; do not publish as final.
- Payout flat: **₹10 per recipient** (not "$0.12").
- Swap: a single 0.30%; do not imply 0.60%.
- Withdrawal: **0%** (the live 5% must not be advertised).

`scripts/pricing-test.ts` (30) keeps the copy/markup in sync with the pricing
module; the legacy live constants (`settlement.ts`, `pricing.ts`) are a separate
release blocker.

## 5. Tax disclosure

Tax treatment is **UNVERIFIED** and must be disclosed as such:
`TAX_POLICY_UNVERIFIED`.

| Item | Status |
|---|---|
| GST on gateway / partner fee | **UNVERIFIED** — tax counsel required |
| TDS (India withholding) | **UNVERIFIED** |
| VAT (non-India) | **UNVERIFIED** |
| ₹699 Pro price | **PROVISIONAL** |

Source: `docs/audit/SELECTED_FEE_POLICY.md` §7. No invoice may state a tax
treatment as settled until counsel signs off.

## 6. Secrets / token hygiene

| Item | Status |
|---|---|
| Exposed `ghp_…` token | **still requires revocation/rotation** (operator action) |
| `SENTRY_AUTH_TOKEN` | absent — error tracking export not exercised |
| Provider API keys | not present; ChangeNOW/1inch are simulated only |

---

## 7. Residual security risk (gated)

| Risk | Severity | Gate |
|---|---|---|
| F-06/F-07/F-08 payout/forward races → double-pay / drain float | Critical | payout off |
| F-09 refund over-reservation | High | refunds |
| F-18 (fixed) but cron still moves money | High | flags off |
| Webhook replay (no freshness) | Medium | — |

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
