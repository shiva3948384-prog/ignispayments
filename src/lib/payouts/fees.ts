// PROPOSED — payout fee & estimate engine (Part 1B). NOT wired.
//
// Produces the exact, itemised "what will this batch cost" receipt BEFORE any
// money moves: principal + flat fee (₹10 per recipient at quote-time FX) + live
// network gas + (cross-currency only) swap-partner fee and third-party liquidity.
// No spread is ever hidden inside a rate.

import { parseUnits } from "../units";
import {
  applyBps,
  inrPaiseToUsdCents,
  PAYOUT_FLAT_FEE_INR_PAISE,
  SWAP_PARTNER_BPS,
} from "../fee/feeEngine";
import type {
  PayoutBatchInput,
  PayoutEstimate,
  PayoutEstimateRecipient,
  PayoutFeeLine,
  PayoutRecipientInput,
} from "./types";

// Re-export the canonical ₹10/recipient constant so callers (and the Round 3
// audit harness) assert against one source of truth rather than a copy.
export { PAYOUT_FLAT_FEE_INR_PAISE };

export const MAX_PAYOUT_RECIPIENTS = 500;

export interface PayoutSwapQuote {
  /** Third-party liquidity / bridge cost for this cross-currency leg, USD cents. */
  liquidityUsdCents: bigint;
  expiresAt: string;
}

export interface PayoutEstimateDeps {
  /** USD cents for one whole unit of `currency`. */
  priceUsdCents(currency: string): Promise<bigint>;
  /** Decimals for `currency`. */
  decimals(currency: string): number;
  /** Live estimated network gas to deliver to one recipient, USD cents. */
  gasUsdCents(input: { currency: string; network: string }): Promise<bigint>;
  /** Optional cross-currency quote; omit for direct-only estimates. */
  swapQuote?(input: {
    fundingCurrency: string;
    currency: string;
    network: string;
    amountUsdCents: bigint;
  }): Promise<PayoutSwapQuote>;
  /**
   * OPTIONAL canonical currency/network/address validator. Returns an error
   * code (`NETWORK_MISMATCH`, `ADDRESS_INVALID`, `UNSUPPORTED_ROUTE`, ...) or
   * null. Critical: a symbol alone is never a network — `USDT` exists on BEP20,
   * ERC20, TRC20 and others, so the caller must validate the (currency, network)
   * pair before any money moves.
   */
  validateRecipient?(r: PayoutRecipientInput): string | null;
  /**
   * OPTIONAL canonical asset key, e.g. `("USDT", "ERC20") -> "USDT.ERC20"` and
   * `("USDT.BEP20", "") -> "USDT.BEP20"`. Used ONLY to decide DIRECT vs
   * CROSS_CHAIN: two rows with the same *symbol* but different networks must not
   * be treated as a direct transfer. Without it the estimate falls back to
   * string equality (safe for canonical ids like "USDT.BEP20", unsafe for bare
   * symbols) — production integration MUST inject it.
   */
  canonicalAsset?(currency: string, network: string): string;
  /**
   * Quote-time FX, micro-INR per 1 USD (e.g. 80_000_000n = ₹80/USD).
   *
   * AUDIT FIX (Round 2, F-16): the flat payout fee is defined in INR (₹10 per
   * recipient). It must be converted at the quote-time rate, never stored as a
   * permanent $0.12. At ₹80/USD, ₹10 = 12.5¢ -> 13¢ (rounded up); at ₹90/USD it
   * is 12¢. The INR amount is invariant; only the USD representation moves.
   */
  fxMicro: () => bigint;
  now?: () => Date;
  ttlSeconds?: number;
}

/**
 * Validate the raw request shape. Throws `TypeError` only for a non-object /
 * wrong top-level shape; per-recipient problems are reported in the estimate.
 */
export function normalizeBatchInput(input: unknown): PayoutBatchInput {
  if (!input || typeof input !== "object") throw new TypeError("Body must be an object");
  const body = input as Record<string, unknown>;
  const fundingCurrency = typeof body.fundingCurrency === "string" ? body.fundingCurrency.trim() : "";
  if (!fundingCurrency) throw new TypeError("fundingCurrency is required");
  if (!Array.isArray(body.recipients)) throw new TypeError("recipients must be an array");
  const recipients: PayoutRecipientInput[] = body.recipients.map((r) => {
    const row = (r ?? {}) as Record<string, unknown>;
    return {
      address: typeof row.address === "string" ? row.address.trim() : "",
      amount: typeof row.amount === "string" || typeof row.amount === "number" ? String(row.amount) : "",
      currency: typeof row.currency === "string" ? row.currency.trim() : "",
      network: typeof row.network === "string" ? row.network.trim() : "",
    };
  });
  return { fundingCurrency, recipients };
}

function fiatLines(
  principal: bigint,
  flat: bigint,
  gas: bigint,
  swap: bigint,
  liquidity: bigint,
): PayoutFeeLine[] {
  return [
    { code: "PAYOUT_PRINCIPAL", label: "Recipient principal", amountUsdCents: principal },
    { code: "PAYOUT_FLAT", label: "Gateway flat fee (₹10 per recipient, quote-time FX)", amountUsdCents: flat },
    { code: "NETWORK_GAS", label: "Blockchain network gas (estimated)", amountUsdCents: gas },
    { code: "SWAP_PARTNER", label: "Swap partner fee (0.30%, cross-currency)", amountUsdCents: swap },
    { code: "THIRD_PARTY_LIQUIDITY", label: "Third-party liquidity / bridge", amountUsdCents: liquidity },
  ];
}

function routeFor(
  fundingCurrency: string,
  r: PayoutRecipientInput,
  deps: PayoutEstimateDeps,
): "DIRECT" | "CROSS_CHAIN" {
  if (deps.canonicalAsset) {
    try {
      const from = deps.canonicalAsset(fundingCurrency, "");
      const to = deps.canonicalAsset(r.currency, r.network);
      if (from && to) return from === to ? "DIRECT" : "CROSS_CHAIN";
    } catch {
      // Fall through to the conservative string comparison below.
    }
  }
  // Legacy fallback: only an exact id match is treated as direct.
  return r.currency === fundingCurrency ? "DIRECT" : "CROSS_CHAIN";
}

export async function estimatePayoutBatch(
  input: PayoutBatchInput,
  deps: PayoutEstimateDeps,
): Promise<PayoutEstimate> {
  const now = (deps.now ?? (() => new Date()))();
  const ttl = deps.ttlSeconds ?? 60;
  const quoteExpiresAt = new Date(now.getTime() + ttl * 1000).toISOString();

  const errors: string[] = [];
  const warnings: string[] = [];
  const recipients: PayoutEstimateRecipient[] = [];

  const count = input.recipients.length;
  if (count === 0) errors.push("NO_RECIPIENTS");
  if (count > MAX_PAYOUT_RECIPIENTS) errors.push("TOO_MANY_RECIPIENTS");
  if (!input.fundingCurrency) errors.push("FUNDING_CURRENCY_REQUIRED");

  let principalTotal = 0n;
  let gasTotal = 0n;
  let swapTotal = 0n;
  let liquidityTotal = 0n;

  for (let index = 0; index < input.recipients.length; index++) {
    const r = input.recipients[index];
    const row: PayoutEstimateRecipient = {
      index,
      address: r.address,
      amount: r.amount,
      currency: r.currency,
      network: r.network,
      route: routeFor(input.fundingCurrency, r, deps),
      principalUsdCents: 0n,
      networkGasUsdCents: 0n,
      swapPartnerFeeUsdCents: 0n,
      liquidityUsdCents: 0n,
      totalDebitUsdCents: 0n,
    };

    if (!r.address) row.error = `RECIPIENT_ADDRESS_MISSING:${index}`;
    if (!r.currency) row.error = row.error ?? `RECIPIENT_CURRENCY_MISSING:${index}`;
    if (!r.network) row.error = row.error ?? `RECIPIENT_NETWORK_MISSING:${index}`;

    // Symbol alone !== network. The injected validator is the single place that
    // knows the canonical (currency, network, address-format) capability set.
    if (!row.error && deps.validateRecipient) {
      const code = deps.validateRecipient(r);
      if (code) row.error = code.includes(":") ? code : `${code}:${index}`;
    }

    let decimals: number | null = null;
    try {
      decimals = deps.decimals(r.currency);
    } catch {
      row.error = row.error ?? `UNSUPPORTED_CURRENCY:${index}`;
    }

    if (decimals !== null && !row.error) {
      let units = 0n;
      try {
        units = parseUnits(r.amount, decimals);
      } catch {
        row.error = `INVALID_AMOUNT:${index}`;
      }
      if (!row.error && units <= 0n) row.error = `NON_POSITIVE_AMOUNT:${index}`;

      if (!row.error) {
        try {
          const price = await deps.priceUsdCents(r.currency);
          row.principalUsdCents = price > 0n ? (units * price) / 10n ** BigInt(decimals) : 0n;
          if (row.principalUsdCents <= 0n) row.error = `PRICE_UNAVAILABLE:${index}`;
        } catch {
          row.error = `PRICE_UNAVAILABLE:${index}`;
        }
      }
    }

    if (row.error) {
      errors.push(row.error);
      recipients.push(row);
      continue;
    }

    try {
      row.networkGasUsdCents = await deps.gasUsdCents({ currency: r.currency, network: r.network });
      if (row.networkGasUsdCents < 0n) row.networkGasUsdCents = 0n;
    } catch {
      // AUDIT FIX (isolated): a zero gas fallback *understates* the merchant's
      // total debit, so the balance check can pass and the payout can overdraw.
      // An estimate we cannot price exactly must be invalid, not merely a warning.
      warnings.push(`GAS_ESTIMATE_UNAVAILABLE:${index}`);
      errors.push(`GAS_ESTIMATE_UNAVAILABLE:${index}`);
      row.networkGasUsdCents = 0n;
    }

    if (row.route === "CROSS_CHAIN") {
      row.swapPartnerFeeUsdCents = applyBps(row.principalUsdCents, SWAP_PARTNER_BPS);
      if (deps.swapQuote) {
        try {
          const q = await deps.swapQuote({
            fundingCurrency: input.fundingCurrency,
            currency: r.currency,
            network: r.network,
            amountUsdCents: row.principalUsdCents,
          });
          row.liquidityUsdCents = q.liquidityUsdCents > 0n ? q.liquidityUsdCents : 0n;
        } catch {
          // AUDIT FIX (isolated): unknown third-party liquidity also understates
          // the total, so a failed quote invalidates the estimate.
          warnings.push(`SWAP_QUOTE_FAILED:${index}`);
          errors.push(`SWAP_QUOTE_FAILED:${index}`);
        }
      } else {
        warnings.push(`SWAP_QUOTE_UNAVAILABLE:${index}`);
        errors.push(`SWAP_QUOTE_UNAVAILABLE:${index}`);
      }
    }

    row.totalDebitUsdCents =
      row.principalUsdCents +
      row.networkGasUsdCents +
      row.swapPartnerFeeUsdCents +
      row.liquidityUsdCents;

    principalTotal += row.principalUsdCents;
    gasTotal += row.networkGasUsdCents;
    swapTotal += row.swapPartnerFeeUsdCents;
    liquidityTotal += row.liquidityUsdCents;

    recipients.push(row);
  }

  // AUDIT FIX (Round 2, F-16): ₹10/recipient is the source of truth. It is
  // converted at the quote-time FX and rounded UP, so the platform fee is always
  // exactly ₹10 per recipient in INR regardless of the simulated USD rate.
  const fxMicro = deps.fxMicro();
  const flatPerRecipientUsdCents = inrPaiseToUsdCents(PAYOUT_FLAT_FEE_INR_PAISE, fxMicro);
  const flatFeeInrPaise = PAYOUT_FLAT_FEE_INR_PAISE * BigInt(count);
  const flatFeeUsdCents = flatPerRecipientUsdCents * BigInt(count);
  const totalRequiredUsdCents =
    principalTotal + flatFeeUsdCents + gasTotal + swapTotal + liquidityTotal;

  return {
    version: "1.0",
    valid: errors.length === 0,
    errors,
    warnings,
    fundingCurrency: input.fundingCurrency,
    recipientCount: count,
    principalUsdCents: principalTotal,
    flatFeeInrPaise,
    fxMicro,
    flatFeeUsdCents,
    networkGasUsdCents: gasTotal,
    swapPartnerFeeUsdCents: swapTotal,
    liquidityUsdCents: liquidityTotal,
    totalRequiredUsdCents,
    recipients,
    lineItems: fiatLines(principalTotal, flatFeeUsdCents, gasTotal, swapTotal, liquidityTotal),
    quoteExpiresAt,
  };
}