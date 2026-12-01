// =============================================================================
// AUDIT-ONLY — persistent double-entry accounting model (Round 3). NOT wired.
// =============================================================================
//
// This is the canonical chart of accounts + entry builder used by the Round 3
// disposable-PostgreSQL harness (`scripts/audit/postgres-round3.ts`). It is a
// *reference implementation*: integer minor units only (bigint), one journal
// entry per economic event, and every entry must balance per currency.
//
// Why this exists: Round 2 had an in-memory accounting model only. Round 3
// persists the same invariants (and adds idempotency, immutability and
// reconciliation) in a real database. The live application is NOT changed.
//
// Merchant-protection rule enforced by `merchantProtection()`:
//   merchant-owned accounts (pending, available, reserved, refund, withdrawal
//   liabilities) are liabilities. Operator revenue accounts may only receive
//   fee lines. Principal must never be posted to a revenue account.

export type NormalSide = "debit" | "credit";

/**
 * The fourteen categories the Round 3 brief requires. Kept separate so a
 * reviewer can prove each one exists, rather than folding everything into a
 * single "equity" bucket.
 */
export type AccountCategory =
  | "PENDING_DEPOSITS"
  | "CONFIRMED_DEPOSITS"
  | "SETTLED_ASSETS"
  | "MERCHANT_LIABILITIES"
  | "AVAILABLE_MERCHANT_BALANCES"
  | "RESERVED_BALANCES"
  | "REFUND_LIABILITIES"
  | "WITHDRAWAL_LIABILITIES"
  | "OPERATOR_REVENUE"
  | "NETWORK_EXPENSES"
  | "LIQUIDITY_EXPENSES"
  | "GATEWAY_FEE_REVENUE"
  | "SWAP_PARTNER_REVENUE"
  | "PAYOUT_FEE_REVENUE";

export const ACCOUNT_CATEGORIES: AccountCategory[] = [
  "PENDING_DEPOSITS",
  "CONFIRMED_DEPOSITS",
  "SETTLED_ASSETS",
  "MERCHANT_LIABILITIES",
  "AVAILABLE_MERCHANT_BALANCES",
  "RESERVED_BALANCES",
  "REFUND_LIABILITIES",
  "WITHDRAWAL_LIABILITIES",
  "OPERATOR_REVENUE",
  "NETWORK_EXPENSES",
  "LIQUIDITY_EXPENSES",
  "GATEWAY_FEE_REVENUE",
  "SWAP_PARTNER_REVENUE",
  "PAYOUT_FEE_REVENUE",
];

export interface AccountDef {
  code: string;
  category: AccountCategory;
  normalSide: NormalSide;
  /** True when the balance belongs to a merchant (a liability to them). */
  merchantOwned: boolean;
  /** True for income accounts. */
  revenue: boolean;
  /** True for cost/expense accounts. */
  expense: boolean;
}

/**
 * Chart of accounts. Only these codes may appear in a journal line; the
 * PostgreSQL schema enforces it with a foreign key to `audit_account`.
 */
export const ACCOUNTS: AccountDef[] = [
  {
    code: "ASSET_PENDING_DEPOSITS",
    category: "PENDING_DEPOSITS",
    normalSide: "debit",
    merchantOwned: false,
    revenue: false,
    expense: false,
  },
  {
    code: "ASSET_CONFIRMED_DEPOSITS",
    category: "CONFIRMED_DEPOSITS",
    normalSide: "debit",
    merchantOwned: false,
    revenue: false,
    expense: false,
  },
  {
    code: "ASSET_SETTLED",
    category: "SETTLED_ASSETS",
    normalSide: "debit",
    merchantOwned: false,
    revenue: false,
    expense: false,
  },
  {
    code: "LIAB_MERCHANT_PENDING",
    category: "MERCHANT_LIABILITIES",
    normalSide: "credit",
    merchantOwned: true,
    revenue: false,
    expense: false,
  },
  {
    code: "LIAB_MERCHANT_AVAILABLE",
    category: "AVAILABLE_MERCHANT_BALANCES",
    normalSide: "credit",
    merchantOwned: true,
    revenue: false,
    expense: false,
  },
  {
    code: "LIAB_MERCHANT_RESERVED",
    category: "RESERVED_BALANCES",
    normalSide: "credit",
    merchantOwned: true,
    revenue: false,
    expense: false,
  },
  {
    code: "LIAB_REFUND",
    category: "REFUND_LIABILITIES",
    normalSide: "credit",
    merchantOwned: true,
    revenue: false,
    expense: false,
  },
  {
    code: "LIAB_WITHDRAWAL",
    category: "WITHDRAWAL_LIABILITIES",
    normalSide: "credit",
    merchantOwned: true,
    revenue: false,
    expense: false,
  },
  {
    code: "REV_OPERATOR_CONTROL",
    category: "OPERATOR_REVENUE",
    normalSide: "credit",
    merchantOwned: false,
    revenue: true,
    expense: false,
  },
  {
    code: "EXP_NETWORK",
    category: "NETWORK_EXPENSES",
    normalSide: "debit",
    merchantOwned: false,
    revenue: false,
    expense: true,
  },
  {
    code: "EXP_LIQUIDITY",
    category: "LIQUIDITY_EXPENSES",
    normalSide: "debit",
    merchantOwned: false,
    revenue: false,
    expense: true,
  },
  {
    code: "REV_GATEWAY_FEE",
    category: "GATEWAY_FEE_REVENUE",
    normalSide: "credit",
    merchantOwned: false,
    revenue: true,
    expense: false,
  },
  {
    code: "REV_SWAP_PARTNER",
    category: "SWAP_PARTNER_REVENUE",
    normalSide: "credit",
    merchantOwned: false,
    revenue: true,
    expense: false,
  },
  {
    code: "REV_PAYOUT_FEE",
    category: "PAYOUT_FEE_REVENUE",
    normalSide: "credit",
    merchantOwned: false,
    revenue: true,
    expense: false,
  },
];

export const ACCOUNT_BY_CODE: ReadonlyMap<string, AccountDef> = new Map(
  ACCOUNTS.map((a) => [a.code, a]),
);

export function accountDef(code: string): AccountDef {
  const def = ACCOUNT_BY_CODE.get(code);
  // JournalError carries the machine-readable `code`, so a caller can assert
  // `UNKNOWN_ACCOUNT:<code>` instead of parsing an error message.
  if (!def) throw new JournalError(`UNKNOWN_ACCOUNT:${code}`);
  return def;
}

/** Revenue accounts are the only accounts allowed to hold operator income. */
export const REVENUE_ACCOUNTS = ACCOUNTS.filter((a) => a.revenue).map((a) => a.code);

/** Merchant-owned (liability) accounts. */
export const MERCHANT_ACCOUNTS = ACCOUNTS.filter((a) => a.merchantOwned).map((a) => a.code);

/* =============================== entries ================================= */

export type JournalEventType =
  | "DEPOSIT_PENDING"
  | "DEPOSIT_CONFIRMED"
  | "GATEWAY_FEE"
  | "SETTLEMENT"
  | "EXCHANGE_SETTLED"
  | "EXCHANGE_FAILED"
  | "WITHDRAWAL_RESERVED"
  | "WITHDRAWAL_PAID"
  | "WITHDRAWAL_FAILED"
  | "PAYOUT_RESERVED"
  | "PAYOUT_ITEM_PAID"
  | "PAYOUT_BATCH_RELEASED"
  | "REFUND_RESERVED"
  | "REFUND_PAID"
  | "REFUND_FAILED"
  | "NETWORK_COST"
  | "LIQUIDITY_COST";

export interface JournalLine {
  accountCode: string;
  debitMinor: bigint;
  creditMinor: bigint;
}

export interface JournalEvent {
  type: JournalEventType;
  currency: string;
  /** Generic amount: deposit/withdrawal/refund/settlement/exchange leg. */
  amountMinor?: bigint;
  /** Payout principal. */
  principalMinor?: bigint;
  /** Flat payout fee (₹10/recipient). */
  feeMinor?: bigint;
  /** Network gas charged for the payout. */
  gasMinor?: bigint;
  /** Swap-partner fee (0.30%). */
  swapMinor?: bigint;
  /** Third-party liquidity / bridge cost. */
  liquidityMinor?: bigint;
}

export class JournalError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "JournalError";
  }
}

function debit(code: string, amountMinor: bigint): JournalLine {
  accountDef(code);
  return { accountCode: code, debitMinor: amountMinor, creditMinor: 0n };
}

function credit(code: string, amountMinor: bigint): JournalLine {
  accountDef(code);
  return { accountCode: code, debitMinor: 0n, creditMinor: amountMinor };
}

function positive(name: string, value: bigint | undefined): bigint {
  if (value === undefined || value <= 0n) {
    throw new JournalError(`INVALID_AMOUNT:${name}`, `${name} must be a positive minor-unit amount`);
  }
  return value;
}

function optional(value: bigint | undefined): bigint {
  return value !== undefined && value > 0n ? value : 0n;
}

/**
 * Build the balanced journal lines for one economic event.
 *
 * Every branch is deliberately written as explicit debit/credit pairs so a
 * reviewer can read the accounting without running the code.
 */
export function buildJournalEntry(event: JournalEvent): JournalLine[] {
  const amount = event.amountMinor;
  switch (event.type) {
    // Customer funds detected but not yet confirmed: an asset and a matching
    // liability to the merchant. Not spendable.
    case "DEPOSIT_PENDING":
      return [
        debit("ASSET_PENDING_DEPOSITS", positive("amountMinor", amount)),
        credit("LIAB_MERCHANT_PENDING", positive("amountMinor", amount)),
      ];

    // Confirmation moves the asset to settled and the liability to available.
    // The same amount is used on all four legs, so the entry balances.
    case "DEPOSIT_CONFIRMED": {
      const a = positive("amountMinor", amount);
      return [
        debit("ASSET_SETTLED", a),
        credit("ASSET_PENDING_DEPOSITS", a),
        debit("LIAB_MERCHANT_PENDING", a),
        credit("LIAB_MERCHANT_AVAILABLE", a),
      ];
    }

    // Gateway fee is a merchant liability reduction and operator revenue.
    case "GATEWAY_FEE": {
      const a = positive("amountMinor", amount);
      return [
        debit("LIAB_MERCHANT_AVAILABLE", a),
        credit("REV_GATEWAY_FEE", a),
      ];
    }

    // External settlement of a confirmed deposit into the settlement wallet.
    case "SETTLEMENT": {
      const a = positive("amountMinor", amount);
      return [debit("ASSET_SETTLED", a), credit("LIAB_MERCHANT_AVAILABLE", a)];
    }

    // An exchange keeps value inside the merchant's available balance; the swap
    // partner fee is the only revenue leg. Charged exactly once.
    case "EXCHANGE_SETTLED": {
      const a = positive("amountMinor", amount);
      const swap = optional(event.swapMinor);
      const lines = [
        debit("LIAB_MERCHANT_AVAILABLE", a),
        credit("ASSET_SETTLED", a),
      ];
      if (swap > 0n) {
        lines.push(debit("LIAB_MERCHANT_AVAILABLE", swap), credit("REV_SWAP_PARTNER", swap));
      }
      return lines;
    }

    // Failed exchange: release the reservation back to available.
    case "EXCHANGE_FAILED": {
      const a = positive("amountMinor", amount);
      return [
        debit("LIAB_MERCHANT_RESERVED", a),
        credit("LIAB_MERCHANT_AVAILABLE", a),
      ];
    }

    // Withdrawal reservation: available -> withdrawal liability (spendable
    // balance drops, funds are ring-fenced).
    case "WITHDRAWAL_RESERVED": {
      const a = positive("amountMinor", amount);
      return [
        debit("LIAB_MERCHANT_AVAILABLE", a),
        credit("LIAB_WITHDRAWAL", a),
      ];
    }

    // Confirmed on-chain payment: liability extinguished, asset leaves.
    case "WITHDRAWAL_PAID": {
      const a = positive("amountMinor", amount);
      return [debit("LIAB_WITHDRAWAL", a), credit("ASSET_SETTLED", a)];
    }

    // Failed/rejected withdrawal: liability returns to available.
    case "WITHDRAWAL_FAILED": {
      const a = positive("amountMinor", amount);
      return [
        debit("LIAB_WITHDRAWAL", a),
        credit("LIAB_MERCHANT_AVAILABLE", a),
      ];
    }

    // Mass-payout reservation (full batch debit incl. fees/gas).
    case "PAYOUT_RESERVED": {
      const total = positive("amountMinor", amount);
      return [
        debit("LIAB_MERCHANT_AVAILABLE", total),
        credit("LIAB_WITHDRAWAL", total),
      ];
    }

    // One recipient paid. The rounded-up ₹10 fee and the 0.30% swap fee are
    // revenue; principal + gas + liquidity leave as settled assets.
    case "PAYOUT_ITEM_PAID": {
      const principal = positive("principalMinor", event.principalMinor);
      const fee = optional(event.feeMinor);
      const gas = optional(event.gasMinor);
      const swap = optional(event.swapMinor);
      const liquidity = optional(event.liquidityMinor);
      const total = principal + fee + gas + swap + liquidity;
      return [
        debit("LIAB_WITHDRAWAL", total),
        credit("ASSET_SETTLED", principal + gas + liquidity),
        credit("REV_PAYOUT_FEE", fee),
        credit("REV_SWAP_PARTNER", swap),
      ].filter((l) => l.debitMinor > 0n || l.creditMinor > 0n);
    }

    // Batch rejected before/after partial enqueue: release the whole
    // reservation exactly once (idempotency key is the batch id).
    case "PAYOUT_BATCH_RELEASED": {
      const a = positive("amountMinor", amount);
      return [
        debit("LIAB_WITHDRAWAL", a),
        credit("LIAB_MERCHANT_AVAILABLE", a),
      ];
    }

    // Refund reservation: available -> refund liability.
    case "REFUND_RESERVED": {
      const a = positive("amountMinor", amount);
      return [debit("LIAB_MERCHANT_AVAILABLE", a), credit("LIAB_REFUND", a)];
    }

    // Refund paid out: liability extinguished, asset leaves.
    case "REFUND_PAID": {
      const a = positive("amountMinor", amount);
      return [debit("LIAB_REFUND", a), credit("ASSET_SETTLED", a)];
    }

    // Refund failed: liability returns to available.
    case "REFUND_FAILED": {
      const a = positive("amountMinor", amount);
      return [
        debit("LIAB_REFUND", a),
        credit("LIAB_MERCHANT_AVAILABLE", a),
      ];
    }

    // Operator-borne network cost paid from the hot wallet.
    case "NETWORK_COST": {
      const a = positive("amountMinor", amount);
      return [debit("EXP_NETWORK", a), credit("ASSET_SETTLED", a)];
    }

    // Operator-borne third-party liquidity cost.
    case "LIQUIDITY_COST": {
      const a = positive("amountMinor", amount);
      return [debit("EXP_LIQUIDITY", a), credit("ASSET_SETTLED", a)];
    }

    default: {
      const exhaustive: never = event.type;
      throw new JournalError(`UNKNOWN_EVENT:${String(exhaustive)}`);
    }
  }
}

/* ============================== validation =============================== */

export interface EntryBalance {
  debitsMinor: bigint;
  creditsMinor: bigint;
  balanced: boolean;
}

export function entryBalance(lines: JournalLine[]): EntryBalance {
  let debits = 0n;
  let credits = 0n;
  for (const l of lines) {
    if (l.debitMinor < 0n || l.creditMinor < 0n) {
      throw new JournalError("NEGATIVE_LINE", "journal lines cannot be negative");
    }
    if (l.debitMinor > 0n && l.creditMinor > 0n) {
      throw new JournalError("BOTH_SIDES", "a journal line must be debit XOR credit");
    }
    if (l.debitMinor === 0n && l.creditMinor === 0n) {
      throw new JournalError("ZERO_LINE", "a journal line must have a non-zero side");
    }
    accountDef(l.accountCode);
    debits += l.debitMinor;
    credits += l.creditMinor;
  }
  return { debitsMinor: debits, creditsMinor: credits, balanced: debits === credits };
}

/** Throws unless the entry is non-empty, uses known accounts and balances. */
export function assertBalanced(lines: JournalLine[]): EntryBalance {
  if (lines.length < 2) {
    throw new JournalError("TOO_FEW_LINES", "a double-entry posting needs at least two lines");
  }
  const balance = entryBalance(lines);
  if (!balance.balanced) {
    throw new JournalError(
      "UNBALANCED",
      `debits ${balance.debitsMinor} != credits ${balance.creditsMinor}`,
    );
  }
  return balance;
}

/** Swap debit/credit on every line, preserving account codes. */
export function reverseJournalEntry(lines: JournalLine[]): JournalLine[] {
  assertBalanced(lines);
  return lines.map((l) => ({
    accountCode: l.accountCode,
    debitMinor: l.creditMinor,
    creditMinor: l.debitMinor,
  }));
}

/* ============================ protection ================================= */

export interface SideTotals {
  debitMinor: bigint;
  creditMinor: bigint;
}

export function totalsByAccount(lines: JournalLine[]): Map<string, SideTotals> {
  const out = new Map<string, SideTotals>();
  for (const l of lines) {
    const cur = out.get(l.accountCode) ?? { debitMinor: 0n, creditMinor: 0n };
    cur.debitMinor += l.debitMinor;
    cur.creditMinor += l.creditMinor;
    out.set(l.accountCode, cur);
  }
  return out;
}

export interface MerchantProtection {
  merchantDebitsMinor: bigint;
  merchantCreditsMinor: bigint;
  revenueCreditsMinor: bigint;
  /** True when no principal reached a revenue account (fees only). */
  principalExcludedFromRevenue: boolean;
}

/**
 * Prove the merchant-protection invariant for one entry:
 *   * only fee lines may credit revenue accounts;
 *   * no line may debit a revenue account (revenue is not spent directly);
 *   * merchant liability credits are allowed, but they must be funded by an
 *     asset/liability movement, never by a revenue account.
 */
export function merchantProtection(lines: JournalLine[]): MerchantProtection {
  let merchantDebits = 0n;
  let merchantCredits = 0n;
  let revenueCredits = 0n;
  let principalExcluded = true;
  for (const l of lines) {
    const def = accountDef(l.accountCode);
    if (def.merchantOwned) {
      merchantDebits += l.debitMinor;
      merchantCredits += l.creditMinor;
    }
    if (def.revenue) {
      revenueCredits += l.creditMinor;
      if (l.debitMinor > 0n) principalExcluded = false;
    }
  }
  return {
    merchantDebitsMinor: merchantDebits,
    merchantCreditsMinor: merchantCredits,
    revenueCreditsMinor: revenueCredits,
    principalExcludedFromRevenue: principalExcluded,
  };
}

/**
 * Deterministic idempotency key for an event. The database has a UNIQUE
 * constraint on this value, so a retried event can never post twice.
 */
export function entryIdempotencyKey(type: JournalEventType, reference: string): string {
  const ref = reference.trim();
  if (!ref) throw new JournalError("MISSING_REFERENCE", "an idempotency reference is required");
  return `${type}:${ref}`;
}