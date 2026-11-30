# Financial Accounting Review

**Harness:** `scripts/audit/accounting-integrity.ts`
**Command:** `npx tsx scripts/audit/accounting-integrity.ts`
**Result:** **31 passed, 0 failed** (exit 0, 0.2 s)
**Reference model:** `src/lib/audit/accounting.ts` (audit-only, not wired).
**Isolation:** pure in-memory `bigint` ledger. No DB, no network, no funds.

---

## 1. The core gap: derived balances, not a journal (XR-01)

The live app computes a merchant's balance by **summing** payment / withdrawal / refund rows (`src/lib/settlement.ts`). There is **no append-only double-entry journal**:

- `prisma/schema.prisma` has **no** `JournalEntry`/`LedgerEntry`/`Journal` model.
- `prisma/proposed/transparent-payments.prisma` also has **no** journal model.
- There is **no** stored mutable balance counter (balances are derived), which avoids drift from the payment history but also means **no period close, no tamper-evidence, and no double-entry proof**.

The harness asserts all three (`accounting-integrity.ts` "repo gap" group). This is gate **XR-01** and must be reviewed by an external accountant.

## 2. Reference double-entry model

Accounts (`accounting.ts:16-26`):
`CUSTOMER_FUNDS`, `HOT_WALLET` (assets); `MERCHANT_PAYABLE`, `RECIPIENT_PAYABLE`, `REFUND_PAYABLE`, `NETWORK_GAS_PAYABLE`, `LIQUIDITY_PAYABLE` (liabilities / pass-through); `OPERATOR_REVENUE`, `SWAP_PARTNER_REVENUE`, `PAYOUT_FLAT_REVENUE` (revenue).

Every entry must satisfy `sum(postings) === 0n` or `post()` **throws** (`accounting.ts:44-53`). Debit-positive balances; `liability()` returns the positive magnitude.

## 3. Assertions (31)

### pay-in (4)

A $100 pay-in with $0.30 gateway, $0.05 gas:

| Assertion | Expected |
|---|---|
| Customer funds debited | $100.00 |
| Merchant payable | **$99.65** |
| Operator revenue = gateway only | **$0.30** |
| Gas payable | $0.05 |

### swap — single 0.30% (4)

A $100 swap, **gateway 0**, partner $0.30, liquidity $1.00:

| Assertion | Expected |
|---|---|
| Merchant nets $98.70 (cumulative $198.35) | ✓ |
| Partner revenue separate | $0.30 |
| Liquidity is a **pass-through payable** | $1.00 |
| **Gateway revenue unchanged (0.30% not doubled)** | $0.30 |

### mass payout (7)

Principal $100, flat $0.39 (3 × ₹10 at ₹80), gas $0.15, partner $0.30, liquidity $0.07:

| Assertion | Expected |
|---|---|
| `principal + fees = debit` | $100.91 |
| Merchant liability after payout | $97.44 |
| Recipients owed principal | $100.00 |
| Flat revenue = 3 × ₹10 | $0.39 |
| Gas payable accumulates | $0.20 |
| Partner revenue accumulates | $0.60 |
| Liquidity payable accumulates | $1.07 |

### withdrawal — 0% (3)

| Assertion | Expected |
|---|---|
| Merchant liability after $50 | $47.44 |
| **No operator commission booked** | revenue still $0.30 |
| Hot wallet credited | $50.00 |

### refund (2)

Merchant liability after $20 → $27.44; refund payable $20.00.

### invariants (6)

| Assertion | Expected |
|---|---|
| Every entry balances | 5 entries |
| **Sum of all account balances = 0** | 0 |
| Merchant liability = inflows − outflows | $27.44 |
| Revenue = gateway + partner + flat | $0.30 + $0.60 + $0.39 |
| Pass-through (gas + liquidity) ≠ revenue | $0.20 + $1.07 |
| **Assets = liabilities** | $100 + $50 = liabilities |

### guards (2)

- An unbalanced entry is **rejected** (throws).
- An overdraft is **detectable**: after a $50 withdrawal on a $10 pay-in, merchant payable goes debit-positive (a negative liability).

### repo gap (3)

Live schema has no journal; proposed schema has no journal; balances are derived (no `MerchantBalance` model).

## 4. What this proves (and what it does not)

**Proves:** the identities a correct double-entry implementation must satisfy, and that the accounting *semantics* of the selected fee model (single 0.30% swap, pass-through ≠ revenue, 0% withdrawal) are internally consistent.

**Does not prove:** that the **live** system satisfies them. The live system is derived, not double-entry, and has three known races (F-06…F-08) plus a refund check-then-create race (F-09). Those are live-code defects, not model defects.

## 5. Live-code accounting risks

| ID | Risk | Evidence |
|---|---|---|
| F-09 | `createRefund` reserves against outstanding refunds with no transaction; two concurrent calls can both pass. | `src/lib/refunds.ts:95-155` |
| F-08 | `forwardOperatorProfit` can send merchant float below liability. | `src/lib/payout/index.ts:461-486` |
| F-10 | No journal → no period close / tamper-evidence. | XR-01 |

## 6. Verdict

The reference model is sound and the selected policy is accounting-consistent. The **live ledger does not meet** the double-entry standard and is an **open external-review gate (XR-01)**. Production accounting must not be certified from this audit.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**