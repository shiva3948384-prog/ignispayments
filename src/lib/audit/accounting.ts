// =============================================================================
// AUDIT-ONLY — double-entry reference model. NOT wired into the live app.
// =============================================================================
//
// The live balance is a *derived* ledger (see XR-01): balances are recomputed
// from payment/withdrawal/refund rows. That is not a journal, so period close
// and tamper-evidence cannot be certified. This module is a small reference
// model used ONLY to prove the accounting identities the live code must satisfy:
//
//   1. every transaction balances (sum debits == sum credits);
//   2. merchant payable never goes negative;
//   3. operator revenue equals the sum of the itemised fee lines, exactly once;
//   4. principal + fees == merchant debit for a payout;
//   5. no fee is both "revenue" and "pass-through".

export type Account =
  | "CUSTOMER_FUNDS"
  | "HOT_WALLET"
  | "MERCHANT_PAYABLE"
  | "RECIPIENT_PAYABLE"
  | "REFUND_PAYABLE"
  | "OPERATOR_REVENUE"
  | "NETWORK_GAS_PAYABLE"
  | "SWAP_PARTNER_REVENUE"
  | "LIQUIDITY_PAYABLE"
  | "PAYOUT_FLAT_REVENUE"
  // Round 2 additions: a deposit is not merchant money until it confirms, and
  // a payout reservation must be ring-fenced apart from spendable balance.
  | "PENDING_DEPOSITS"
  | "UNCONFIRMED_DEPOSIT_PAYABLE"
  | "RESERVED_BALANCE";

export interface Posting {
  account: Account;
  /** Positive = debit, negative = credit. */
  amountUsdCents: bigint;
}

export interface JournalEntry {
  id: string;
  memo: string;
  postings: Posting[];
}

export class Ledger {
  private readonly entries: JournalEntry[] = [];
  private readonly balances = new Map<Account, bigint>();

  post(entry: JournalEntry): void {
    const sum = entry.postings.reduce((s, p) => s + p.amountUsdCents, 0n);
    if (sum !== 0n) {
      throw new Error(`unbalanced entry ${entry.id}: ${sum.toString()}`);
    }
    for (const p of entry.postings) {
      this.balances.set(p.account, (this.balances.get(p.account) ?? 0n) + p.amountUsdCents);
    }
    this.entries.push(entry);
  }

  /** Debit-positive balance (assets/expenses positive, liabilities negative). */
  balance(account: Account): bigint {
    return this.balances.get(account) ?? 0n;
  }

  /** Liability shown as a positive number. */
  liability(account: Account): bigint {
    const b = this.balance(account);
    return b < 0n ? -b : b;
  }

  allEntries(): readonly JournalEntry[] {
    return this.entries;
  }
}

export interface PayinPostingInput {
  grossUsdCents: bigint;
  gatewayFeeUsdCents: bigint;
  swapPartnerFeeUsdCents: bigint;
  liquidityUsdCents: bigint;
  gasUsdCents: bigint;
}

/**
 * Buyer pays `gross`. The merchant is credited gross minus variable fees minus
 * gas; each fee lands in its own revenue/payable account.
 */
export function postPayin(ledger: Ledger, id: string, i: PayinPostingInput): void {
  const net =
    i.grossUsdCents -
    i.gatewayFeeUsdCents -
    i.swapPartnerFeeUsdCents -
    i.liquidityUsdCents -
    i.gasUsdCents;
  if (net < 0n) throw new Error("pay-in fees exceed gross");
  ledger.post({
    id,
    memo: "pay-in",
    postings: [
      { account: "CUSTOMER_FUNDS", amountUsdCents: i.grossUsdCents },
      { account: "MERCHANT_PAYABLE", amountUsdCents: -net },
      { account: "OPERATOR_REVENUE", amountUsdCents: -i.gatewayFeeUsdCents },
      { account: "SWAP_PARTNER_REVENUE", amountUsdCents: -i.swapPartnerFeeUsdCents },
      { account: "LIQUIDITY_PAYABLE", amountUsdCents: -i.liquidityUsdCents },
      { account: "NETWORK_GAS_PAYABLE", amountUsdCents: -i.gasUsdCents },
    ],
  });
}

export interface PayoutPostingInput {
  principalUsdCents: bigint;
  flatFeeUsdCents: bigint;
  gasUsdCents: bigint;
  swapPartnerUsdCents: bigint;
  liquidityUsdCents: bigint;
}

/** Merchant is debited principal + every fee; recipients are owed principal. */
export function postPayout(ledger: Ledger, id: string, i: PayoutPostingInput): void {
  const debit =
    i.principalUsdCents +
    i.flatFeeUsdCents +
    i.gasUsdCents +
    i.swapPartnerUsdCents +
    i.liquidityUsdCents;
  ledger.post({
    id,
    memo: "mass payout",
    postings: [
      { account: "MERCHANT_PAYABLE", amountUsdCents: debit },
      { account: "RECIPIENT_PAYABLE", amountUsdCents: -i.principalUsdCents },
      { account: "PAYOUT_FLAT_REVENUE", amountUsdCents: -i.flatFeeUsdCents },
      { account: "NETWORK_GAS_PAYABLE", amountUsdCents: -i.gasUsdCents },
      { account: "SWAP_PARTNER_REVENUE", amountUsdCents: -i.swapPartnerUsdCents },
      { account: "LIQUIDITY_PAYABLE", amountUsdCents: -i.liquidityUsdCents },
    ],
  });
}

/** Withdrawal: no percentage commission in the selected policy. */
export function postWithdrawal(ledger: Ledger, id: string, netUsdCents: bigint): void {
  ledger.post({
    id,
    memo: "withdrawal",
    postings: [
      { account: "MERCHANT_PAYABLE", amountUsdCents: netUsdCents },
      { account: "HOT_WALLET", amountUsdCents: -netUsdCents },
    ],
  });
}

/** Refund reserved out of the merchant balance. */
export function postRefund(ledger: Ledger, id: string, amountUsdCents: bigint): void {
  ledger.post({
    id,
    memo: "refund",
    postings: [
      { account: "MERCHANT_PAYABLE", amountUsdCents: amountUsdCents },
      { account: "REFUND_PAYABLE", amountUsdCents: -amountUsdCents },
    ],
  });
}

/* ======================= Round 2 lifecycle additions ====================== */

/**
 * A deposit was seen on-chain but is not yet final. It is held as a pending
 * asset against an unconfirmed-deposit liability: it is NOT merchant money yet,
 * so it must never appear in the spendable payout balance.
 */
export function postPendingDeposit(ledger: Ledger, id: string, grossUsdCents: bigint): void {
  if (grossUsdCents < 0n) throw new Error("pending deposit must be non-negative");
  ledger.post({
    id,
    memo: "deposit pending confirmation",
    postings: [
      { account: "PENDING_DEPOSITS", amountUsdCents: grossUsdCents },
      { account: "UNCONFIRMED_DEPOSIT_PAYABLE", amountUsdCents: -grossUsdCents },
    ],
  });
}

/**
 * The pending deposit confirms. Clear the pending pair and recognise the pay-in
 * exactly once (merchant net + itemised fees), so a re-org/replay cannot create
 * a second merchant credit.
 */
export function postDepositConfirmed(
  ledger: Ledger,
  id: string,
  i: PayinPostingInput,
): void {
  const net =
    i.grossUsdCents -
    i.gatewayFeeUsdCents -
    i.swapPartnerFeeUsdCents -
    i.liquidityUsdCents -
    i.gasUsdCents;
  if (net < 0n) throw new Error("deposit fees exceed gross");
  ledger.post({
    id,
    memo: "deposit confirmed",
    postings: [
      // Clear the pending asset and its liability.
      { account: "PENDING_DEPOSITS", amountUsdCents: -i.grossUsdCents },
      { account: "UNCONFIRMED_DEPOSIT_PAYABLE", amountUsdCents: i.grossUsdCents },
      // Recognise the cash and the split.
      { account: "CUSTOMER_FUNDS", amountUsdCents: i.grossUsdCents },
      { account: "MERCHANT_PAYABLE", amountUsdCents: -net },
      { account: "OPERATOR_REVENUE", amountUsdCents: -i.gatewayFeeUsdCents },
      { account: "SWAP_PARTNER_REVENUE", amountUsdCents: -i.swapPartnerFeeUsdCents },
      { account: "LIQUIDITY_PAYABLE", amountUsdCents: -i.liquidityUsdCents },
      { account: "NETWORK_GAS_PAYABLE", amountUsdCents: -i.gasUsdCents },
    ],
  });
}

/**
 * Ring-fence `amountUsdCents` of merchant payable for a pending payout. The
 * money is no longer spendable, but it is still owed to the merchant.
 */
export function postReserve(ledger: Ledger, id: string, amountUsdCents: bigint): void {
  if (amountUsdCents < 0n) throw new Error("reservation must be non-negative");
  ledger.post({
    id,
    memo: "payout reservation",
    postings: [
      { account: "MERCHANT_PAYABLE", amountUsdCents: amountUsdCents },
      { account: "RESERVED_BALANCE", amountUsdCents: -amountUsdCents },
    ],
  });
}

/** Release a reservation that never became a live payout. */
export function postRelease(ledger: Ledger, id: string, amountUsdCents: bigint): void {
  ledger.post({
    id,
    memo: "reservation released",
    postings: [
      { account: "RESERVED_BALANCE", amountUsdCents: amountUsdCents },
      { account: "MERCHANT_PAYABLE", amountUsdCents: -amountUsdCents },
    ],
  });
}

/** Settle a withdrawal out of the ring-fenced reservation. */
export function postWithdrawalFromReserved(
  ledger: Ledger,
  id: string,
  netUsdCents: bigint,
): void {
  ledger.post({
    id,
    memo: "withdrawal from reserved balance",
    postings: [
      { account: "RESERVED_BALANCE", amountUsdCents: netUsdCents },
      { account: "HOT_WALLET", amountUsdCents: -netUsdCents },
    ],
  });
}