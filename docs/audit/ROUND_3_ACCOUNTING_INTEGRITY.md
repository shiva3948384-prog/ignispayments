# Round 3 — Accounting integrity (double-entry reference model)

Round 3 turns the Round 2 in-memory accounting model into a persisted,
database-enforced reference implementation. It is **audit-only** and is not a
Prisma production migration.

## Chart of accounts — 14 accounts, 14 categories

| Code | Category | Normal side |
|---|---|---|
| `ASSET_PENDING_DEPOSITS` | PENDING_DEPOSITS | debit |
| `ASSET_CONFIRMED_DEPOSITS` | CONFIRMED_DEPOSITS | debit |
| `ASSET_SETTLED` | SETTLED_ASSETS | debit |
| `LIAB_MERCHANT_PENDING` | MERCHANT_LIABILITIES | credit |
| `LIAB_MERCHANT_AVAILABLE` | AVAILABLE_MERCHANT_BALANCES | credit |
| `LIAB_MERCHANT_RESERVED` | RESERVED_BALANCES | credit |
| `LIAB_REFUND` | REFUND_LIABILITIES | credit |
| `LIAB_WITHDRAWAL` | WITHDRAWAL_LIABILITIES | credit |
| `REV_OPERATOR_CONTROL` | OPERATOR_REVENUE | credit |
| `EXP_NETWORK` | NETWORK_EXPENSES | debit |
| `EXP_LIQUIDITY` | LIQUIDITY_EXPENSES | debit |
| `REV_GATEWAY_FEE` | GATEWAY_FEE_REVENUE | credit |
| `REV_SWAP_PARTNER` | SWAP_PARTNER_REVENUE | credit |
| `REV_PAYOUT_FEE` | PAYOUT_FEE_REVENUE | credit |

## Journal rules enforced by PostgreSQL

* **Balanced at commit** — a deferred constraint trigger rejects any entry whose
  debit and credit totals differ (`23514`).
* **One side per line** — a line is debit XOR credit, never both, never zero.
* **Non-negative money** — `NUMERIC(38,0)`, integer minor units, no float.
* **Known accounts only** — foreign key to `audit_account` (`23503`).
* **Immutable history** — `BEFORE UPDATE OR DELETE` triggers reject mutation of
  posted entries and lines (`23514`).
* **Idempotent** — `UNIQUE (idempotency_key)` on the entry; a retried event is a
  duplicate, not a second posting.

## Merchant protection

Merchant-owned accounts (pending, available, reserved, refund, withdrawal) are
liabilities. Operator revenue may receive **fee lines only**. The pure model
asserts:

* payout revenue = flat fee + swap fee only;
* principal never reaches a revenue account;
* a payout debit equals the total debit (principal + flat + gas + swap +
  liquidity);
* a confirmed deposit credits the merchant, not revenue.

The database reconciliation also proves that **no revenue account is ever
debited** for principal.

## Persistence evidence

| Metric | Value |
|---|---|
| Accounts | 14 |
| Journal entries | 45 |
| Journal lines | 88 |
| Payout batches | 9 |
| Payout items | 926 |
| Withdrawals | 3 |
| Refunds | 3 |
| Webhook events | 2 |
| Operator forwards | 3 |
| Operator surplus remaining | 10,000 minor |
| Trial balance balanced | **true** |
| Per-merchant reconciliation | **true (7 / 7)** |

## Reconciliation queries

The harness runs two independent checks at the end:

1. `Σ debit = Σ credit` per currency (one currency: USDT).
2. For every merchant, the balance mirror equals the journaled liability:
   * available = `LIAB_MERCHANT_AVAILABLE` net credit;
   * reserved = `LIAB_MERCHANT_RESERVED` + `LIAB_WITHDRAWAL` + `LIAB_REFUND`
     net credit.

Both checks pass. A synthetic gateway-fee revenue entry and an operator-borne
network cost are posted so the revenue and expense accounts are exercised, not
merely defined.