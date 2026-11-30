# Round 2 — Accounting Integrity

Harness: `scripts/audit/accounting-integrity.ts` — **50 passed, 0 failed**,
offline. Reference model: `src/lib/audit/accounting.ts` (audit-only, **not**
wired into the live app).

---

## 1. Why the reference model exists

The live balance is a **derived** ledger: balances are recomputed from
`Payment`/`Withdrawal`/`Refund` rows (`src/lib/settlement.ts`). That is not a
journal, so period close and tamper-evidence cannot be certified (F-10 / XR-01).
`prisma/schema.prisma` has **no** `JournalEntry`/`LedgerEntry` model.

The reference model does not fix that. It **proves the identities the live code
must satisfy**, so a future journal can be validated against them.

## 2. Identities proved

1. Every transaction balances — **Σ debits = Σ credits**.
2. Merchant payable never goes negative.
3. Operator revenue equals the sum of the itemised fee lines, **exactly once**.
4. Principal + fees == merchant debit for a payout.
5. No fee is both "revenue" and "pass-through".
6. **Σ of all account balances = 0** (asset/liability conservation).
7. Pass-through (gas + liquidity) is **not** revenue.

## 3. Round 2 extensions

### 3.1 Pending → confirmed deposit

New accounts/helpers: `PENDING_DEPOSITS`, `UNCONFIRMED_DEPOSIT_PAYABLE`,
`postPendingDeposit`, `postDepositConfirmed`.

A deposit seen on-chain but not final is **not** merchant money:

```
✓ deposit: pending asset = gross
✓ deposit: unconfirmed liability = gross
✓ deposit: pending is NOT merchant money
✓ deposit: pending does not touch customer funds
✓ deposit: pending cleared after confirmation
✓ deposit: merchant payable = gross - fees
✓ deposit: gateway revenue booked once
✓ deposit: a duplicate confirmation is detectable (pending goes negative)
```

A replayed confirmation drives `PENDING_DEPOSITS` negative — the detectable
signal that a deposit was recognised twice (re-org / webhook replay).

### 3.2 Payout reservation lifecycle

New accounts/helpers: `RESERVED_BALANCE`, `postReserve`, `postRelease`,
`postWithdrawalFromReserved`.

A pending payout ring-fences merchant payable without destroying the liability:

```
✓ reserve: merchant payable reduced by the hold
✓ reserve: ring-fenced liability = hold
✓ reserve: spendable + reserved = original merchant payable
✓ reserve: withdrawal settles out of the hold
✓ release: hold fully reversed
✓ release: merchant payable restored
```

This is the accounting shape the F-08 (operator surplus) and F-06/F-07
(duplicate payout) fixes must preserve: the merchant still owns the reserved
money, but it is not spendable and cannot be double-forwarded.

### 3.3 Lifecycle invariants

```
✓ lifecycle: sum of all account balances = 0
✓ lifecycle: every entry balances
```

and the guard block still proves an unbalanced entry is **rejected**.

## 4. Proposed journal schema (NOT applied)

To close F-10/XR-01 the live system needs an append-only journal. The shape to
adopt (proposed only — **do not apply to production**):

```prisma
model JournalEntry {
  id        String   @id @default(cuid())
  postedAt  DateTime @default(now())
  memo      String
  // Idempotency: one logical event posts once.
  eventKey  String   @unique
  postings  JournalPosting[]
}

model JournalPosting {
  id        String   @id @default(cuid())
  entryId   String
  entry     JournalEntry @relation(fields: [entryId], references: [id])
  account   String   // CUSTOMER_FUNDS, MERCHANT_PAYABLE, OPERATOR_REVENUE, ...
  amountMinor BigInt // signed; Σ per entry == 0
  currency  String
}
```

Invariants to enforce in the database: `Σ amountMinor per entry = 0`, `eventKey`
unique (idempotent posting), and no `UPDATE`/`DELETE` on a posted entry
(append-only). **Disposable-DB validation of this schema was NOT RUN** — no
Postgres was available (see §5).

## 5. Disposable-DB validation — NOT RUN

The conservation model is proved in-process. Applying the proposed journal to a
**disposable** Postgres and re-running the identities against real rows was
**NOT RUN**: no `psql`, no `DATABASE_URL` to a disposable instance, ports 5432
closed. Marked **NOT RUN**, not PASS. See `ROUND_2_TEST_EXECUTION.md`.

## 6. What this does **not** prove

- That the **live** system satisfies the identities. The live system is derived,
  not double-entry, and still has F-06…F-09 races. Those are live-code defects.
- That any proposed schema is safe to deploy. It is a proposal pending review.

---

## Result

`accounting-integrity.ts`: **50 passed, 0 failed.** Reference model extended;
no live accounting code changed.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
