// =============================================================================
// PROPOSED — Part 1 fee & transparency engine (NOT wired into the live app).
// =============================================================================
//
// This module is a *design artifact*: nothing imports it, so it is not in any
// runtime bundle. It is typechecked and unit-tested offline only. Wiring it into
// the live IgnisPayments gateway (or changing the current business rules) is a
// financial-infrastructure change and must stay BLOCKED until an independent
// specialist review signs it off. See docs/architecture/PART1_TRANSPARENT_PAYMENTS.md.
//
// Pricing model implemented here (from the Part 1 brief):
//   FREE  : 0% gateway fee on pay-ins up to ₹5,00,000 / month; 0.30% gateway fee
//           on the *excess* volume above the cap.
//   PRO   : flat 0.30% gateway fee on all volume.
//   SWAP  : + 0.30% swap-partner fee, plus exact third-party liquidity/DEX cost
//           and exact network gas — each a SEPARATE line item.
//   PAYOUT: flat ₹10 (~$0.12) per recipient + exact network gas per recipient.
//
// Non-negotiable invariants:
//   1. Every cost is a separate line item (gas / liquidity / swap-partner /
//      gateway / payout-flat). Nothing is folded into an FX spread.
//   2. All money is integer minor units (bigint). No floating point arithmetic.
//   3. Fees always round UP; the merchant/recipient net always rounds DOWN.
//   4. A quote is only valid while `quoteExpiresAt` is in the future; the caller
//      MUST re-quote at confirmation (gas/liquidity move).
//   5. A gross amount below the dynamic minimum is rejected, so a micro-payment
//      can never be eaten by gas.
//   6. The DTO is self-describing: line items sum exactly to `totalFees`.
//
// Units: canonical accounting is USD cents (bigint). Fiat is INR paise (bigint)
// at an explicit `usdToInrMicro` rate (1 USD = micro / 1e6 INR).

/* ================================ types ================================= */

export type PlanTier = "FREE" | "PRO";
export type FeeIntent = "PAYIN" | "SWAP" | "PAYOUT";
export type FeeCategory =
  | "NETWORK_GAS"
  | "THIRD_PARTY_LIQUIDITY"
  | "SWAP_PARTNER"
  | "GATEWAY"
  | "PAYOUT_FLAT";

/** Integer money in the smallest unit of a currency (USD cents, INR paise, …). */
export interface MoneyJson {
  currency: string;
  /** Stringified bigint so JSON never loses precision. */
  minor: string;
  decimals: number;
}

export interface FeeLineItem {
  code: string;
  label: string;
  category: FeeCategory;
  amount: MoneyJson;
  amountInr?: MoneyJson;
  payer: "CUSTOMER" | "MERCHANT" | "PROTOCOL";
  note?: string;
}

export interface FeeBreakdownDTO {
  version: "1.0";
  quoteId: string;
  createdAt: string;
  expiresAt: string;
  merchantId: string;
  plan: PlanTier;
  intent: FeeIntent;
  chain: string;
  /** False if a hard error occurred or the amount is below the dynamic minimum. */
  valid: boolean;
  errors: string[];
  warnings: string[];
  asset: { from: string; to?: string };
  gross: MoneyJson;
  fiat: { currency: "INR"; usdToInr: string; usdToInrMicro: string };
  volume: {
    capInr: MoneyJson;
    usedInr: MoneyJson;
    /** Allowance at quote time, i.e. BEFORE this invoice is counted. */
    remainingFreeInr: MoneyJson;
    /** Allowance after this invoice is counted (what the merchant has left). */
    remainingFreeAfterInr: MoneyJson;
    chargeableInr: MoneyJson;
  };
  lineItems: FeeLineItem[];
  totals: {
    networkGasFee: MoneyJson;
    thirdPartyLiquidityFee: MoneyJson;
    swapPartnerFee: MoneyJson;
    gatewayFee: MoneyJson;
    payoutFlatFee: MoneyJson;
    totalFees: MoneyJson;
    /** Pay-in/swap: what the merchant nets. Payout: what recipients receive. */
    netMerchantAmount: MoneyJson;
    /** Payout only: gross + fees (the merchant's total debit). */
    merchantTotalDebit?: MoneyJson;
  };
  direction: "CREDIT" | "DEBIT";
  minimum: { required: MoneyJson; applied: boolean; reason?: string };
  rounding: "FEES_UP_NET_DOWN";
  sources: {
    gasOracle: string;
    swapProvider?: string;
    swapQuoteId?: string;
    fx: "request";
  };
  humanReadable: string[];
}

/* ============================== providers ================================ */

export type Chain = "bsc" | "polygon" | "tron" | "solana" | "ethereum" | "bitcoin" | (string & {});
export type TxKind = "PAYIN" | "SWAP" | "PAYOUT";

export interface GasOracle {
  /** Exact-ish network gas for one transaction, in USD cents. */
  estimateUsdCents(chain: Chain, kind: TxKind): Promise<bigint>;
}

export interface SwapQuoteRequest {
  merchantId: string;
  chain: Chain;
  fromAsset: string;
  toAsset: string;
  amountUsdCents: bigint;
}

export interface SwapQuoteResult {
  provider: string;
  quoteId: string;
  /** Third-party liquidity/aggregator cost (spread + price impact), USD cents. */
  liquidityFeeUsdCents: bigint;
  priceImpactBps: bigint;
  /** If the provider's gas estimate is authoritative, return it here. */
  networkGasUsdCents?: bigint;
  expiresAt: string;
  /**
   * Provider refund address, when the flow involves moving funds off our own
   * custody (cross-chain). Stored so a failed exchange can return funds to the
   * merchant instead of losing them — part of the "no hidden loss" promise.
   */
  refundAddress?: string;
  /** Raw provider payload, for debugging/reconciliation (never shown to users). */
  raw?: Record<string, unknown>;
}

export interface SwapQuoteProvider {
  quote(req: SwapQuoteRequest): Promise<SwapQuoteResult>;
}

export interface VolumeReader {
  /** Sum of this merchant's settled pay-in volume for the current month, INR paise. */
  monthlyPayinVolumeInrPaise(merchantId: string): Promise<bigint>;
}

export interface FeeEngineDeps {
  gas: GasOracle;
  swap?: SwapQuoteProvider;
  volume: VolumeReader;
}

export interface FeeRequest {
  merchantId: string;
  plan: PlanTier;
  intent: FeeIntent;
  grossUsdCents: bigint;
  chain: Chain;
  fromAsset: string;
  toAsset?: string;
  /** Payout only. The gas oracle returns per-recipient gas for PAYOUT. */
  recipients?: number;
  /** 1 USD = usdToInrMicro / 1e6 INR. Must be > 0. */
  usdToInrMicro: bigint;
  /** Optional overrides (defaults below). */
  payoutFlatFeeUsdCents?: bigint;
  /**
   * AUDIT FIX (Round 3, F-16): a caller may only override the flat payout fee
   * when it explicitly opts in. Without this flag an override is rejected and
   * the estimate is invalid, so an unauthorised caller cannot undercharge.
   */
  allowPayoutFlatOverride?: boolean;
  minimumNetUsdCents?: bigint;
  now?: Date;
  /** Quote lifetime; re-quote required after it. */
  ttlSeconds?: number;
}

/* ============================== constants =============================== */

const BPS = 10_000n;
/** ₹5,00,000 in paise. */
export const FREE_MONTHLY_CAP_INR_PAISE = 50_000_000n;
/** 0.30% in basis points. */
export const GATEWAY_BPS = 30n;
export const SWAP_PARTNER_BPS = 30n;
/** ₹10 in paise (displayed/charged as the flat payout fee). Source of truth. */
export const PAYOUT_FLAT_FEE_INR_PAISE = 1_000n;
/**
 * @deprecated Legacy display constant. AUDIT FIX (Round 3, F-16): it is no
 * longer used by any fee calculation. The payout fee is ₹10 per recipient and
 * MUST be converted with the quote-time `usdToInrMicro`; a missing/zero FX rate
 * now invalidates the quote instead of silently charging $0.12.
 */
export const PAYOUT_FLAT_FEE_USD_CENTS = 12n;
/** Never let a pay-in net the merchant less than this. */
export const MIN_NET_MERCHANT_USD_CENTS = 50n;
/** Gross must be at least this many times the gas cost. */
export const GAS_SAFETY_MULTIPLE = 3n;

/* =============================== helpers ================================ */

/** Ceiling division for non-negative bigints. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error("ceilDiv: divisor must be > 0");
  if (a <= 0n) return 0n;
  return (a + b - 1n) / b;
}

function maxBig(...xs: bigint[]): bigint {
  return xs.reduce((m, x) => (x > m ? x : m), 0n);
}

function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

/** Apply bps to an amount, rounding the fee UP. */
export function applyBps(amount: bigint, bps: bigint): bigint {
  if (amount <= 0n || bps <= 0n) return 0n;
  return ceilDiv(amount * bps, BPS);
}

/** 1 USD = usdToInrMicro/1e6 INR; returns INR paise for a USD-cent amount. */
export function usdCentsToInrPaise(usdCents: bigint, usdToInrMicro: bigint): bigint {
  return (usdCents * usdToInrMicro) / 1_000_000n;
}

/** Inverse of `usdCentsToInrPaise`, rounding the USD charge UP. */
export function inrPaiseToUsdCents(inrPaise: bigint, usdToInrMicro: bigint): bigint {
  if (usdToInrMicro <= 0n) throw new Error("inrPaiseToUsdCents: fx rate must be > 0");
  return ceilDiv(inrPaise * 1_000_000n, usdToInrMicro);
}

function formatMinor(minor: bigint, decimals: number, symbol: string): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${symbol}${whole.toString()}${fraction ? `.${fraction}` : ""}`;
}

function usd(minor: bigint): MoneyJson {
  return { currency: "USD", minor: minor.toString(), decimals: 2 };
}

function inr(paise: bigint): MoneyJson {
  return { currency: "INR", minor: paise.toString(), decimals: 2 };
}

function fmtUsd(minor: bigint): string {
  return formatMinor(minor, 2, "$");
}

function fmtInr(paise: bigint): string {
  return formatMinor(paise, 2, "₹");
}

function newQuoteId(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function iso(date: Date): string {
  return date.toISOString();
}

/* ================================ engine ================================ */

/**
 * Compute an exact, itemized fee breakdown for a pay-in, swap or payout.
 *
 * Pure with respect to money: it only calls the injected providers (gas, swap,
 * volume) — it never reads env, DB or the network directly. Never throws for a
 * business-level problem; those come back in `errors`/`warnings` with
 * `valid: false`. It can throw only if a provider itself throws, which the
 * caller should treat as "quote unavailable".
 */
export async function computeFeeBreakdown(
  req: FeeRequest,
  deps: FeeEngineDeps,
): Promise<FeeBreakdownDTO> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const now = req.now ?? new Date();
  const ttlSeconds = req.ttlSeconds ?? 60;
  // The DTO may not outlive the provider quote that backs it.
  let expiresAtMs = now.getTime() + ttlSeconds * 1000;

  const gross = req.grossUsdCents;
  const isSwap = req.intent === "SWAP";
  const isPayout = req.intent === "PAYOUT";
  // AUDIT FIX (isolated): a swap has exactly ONE 0.30% mechanism — the
  // swap-partner fee line. Previously a PRO swap (or a FREE swap above the
  // monthly cap) also added the 0.30% gateway fee on top, i.e. 0.60% total.
  // Gateway fees apply to pay-ins only; swaps never double-charge.
  const gatewayApplies = !isPayout;
  const chargeGateway = gatewayApplies && !isSwap;

  if (gross <= 0n) errors.push("GROSS_MUST_BE_POSITIVE");
  if (req.usdToInrMicro <= 0n) errors.push("INVALID_FX_RATE");

  // ---- network gas (always itemized separately) ----
  let gasUsd = 0n;
  try {
    gasUsd = await deps.gas.estimateUsdCents(req.chain, isPayout ? "PAYOUT" : req.intent);
  } catch {
    warnings.push("GAS_ORACLE_UNAVAILABLE");
  }
  if (gasUsd < 0n) gasUsd = 0n;

  // ---- swap: third-party liquidity + our partner fee ----
  let liquidityUsd = 0n;
  let swapPartnerUsd = 0n;
  let swapQuote: SwapQuoteResult | undefined;
  if (isSwap) {
    if (!req.toAsset) errors.push("SWAP_REQUIRES_TO_ASSET");
    if (!deps.swap) {
      errors.push("SWAP_PROVIDER_NOT_CONFIGURED");
    } else if (req.toAsset) {
      try {
        swapQuote = await deps.swap.quote({
          merchantId: req.merchantId,
          chain: req.chain,
          fromAsset: req.fromAsset,
          toAsset: req.toAsset,
          amountUsdCents: gross,
        });
        liquidityUsd = swapQuote.liquidityFeeUsdCents > 0n ? swapQuote.liquidityFeeUsdCents : 0n;
        if (swapQuote.networkGasUsdCents !== undefined) {
          gasUsd = swapQuote.networkGasUsdCents > 0n ? swapQuote.networkGasUsdCents : 0n;
        }
        swapPartnerUsd = applyBps(gross, SWAP_PARTNER_BPS);
        // AUDIT FIX (isolated): a provider quote can expire sooner than our
        // default TTL. Never present a quote as valid past the provider's
        // validUntil, and reject one that is already stale.
        const providerExpiry = Date.parse(swapQuote.expiresAt);
        if (Number.isFinite(providerExpiry)) {
          if (providerExpiry <= now.getTime()) errors.push("SWAP_QUOTE_EXPIRED");
          else if (providerExpiry < expiresAtMs) expiresAtMs = providerExpiry;
        }
      } catch {
        errors.push("SWAP_QUOTE_FAILED");
      }
    }
  }

  // ---- gateway fee: tier + monthly ₹5L cap ----
  let usedInr = 0n;
  let remainingFreeInr = 0n;
  let remainingFreeAfterInr = 0n;
  let chargeableInr = 0n;
  let gatewayUsd = 0n;
  if (gatewayApplies) {
    if (req.plan === "PRO") {
      chargeableInr = usdCentsToInrPaise(gross, req.usdToInrMicro);
      gatewayUsd = chargeGateway ? applyBps(gross, GATEWAY_BPS) : 0n;
    } else {
      try {
        usedInr = await deps.volume.monthlyPayinVolumeInrPaise(req.merchantId);
      } catch {
        warnings.push("VOLUME_READER_UNAVAILABLE");
        usedInr = 0n;
        errors.push("CANNOT_VERIFY_MONTHLY_VOLUME");
      }
      if (usedInr < 0n) usedInr = 0n;
      remainingFreeInr =
        usedInr >= FREE_MONTHLY_CAP_INR_PAISE ? 0n : FREE_MONTHLY_CAP_INR_PAISE - usedInr;
      const invoiceInr = usdCentsToInrPaise(gross, req.usdToInrMicro);
      const freePart = minBig(invoiceInr, remainingFreeInr);
      chargeableInr = invoiceInr > freePart ? invoiceInr - freePart : 0n;
      remainingFreeAfterInr = remainingFreeInr - freePart;
      const gatewayInr = chargeGateway ? applyBps(chargeableInr, GATEWAY_BPS) : 0n;
      // An invalid FX rate is reported via `errors`; never throw from the fee
      // math itself (a quote should come back invalid, not crash the caller).
      gatewayUsd =
        chargeGateway && req.usdToInrMicro > 0n
          ? inrPaiseToUsdCents(gatewayInr, req.usdToInrMicro)
          : 0n;
    }
  }

  // ---- payout: flat fee per recipient + gas per recipient ----
  let payoutFlatUsd = 0n;
  let recipients = 0;
  if (isPayout) {
    recipients = Math.max(0, Math.floor(req.recipients ?? 0));
    if (recipients <= 0) errors.push("PAYOUT_REQUIRES_RECIPIENTS");
    // AUDIT FIX (Round 3, F-16): ₹10 per recipient, converted at the quote-time
    // FX and rounded UP. There is NO $0.12 fallback: an invalid FX rate makes
    // the quote invalid. An override is accepted only with an explicit opt-in.
    let perRecipient = 0n;
    if (req.payoutFlatFeeUsdCents !== undefined) {
      if (req.allowPayoutFlatOverride !== true) {
        errors.push("PAYOUT_FLAT_OVERRIDE_NOT_AUTHORIZED");
      } else {
        perRecipient = req.payoutFlatFeeUsdCents;
      }
    } else if (req.usdToInrMicro > 0n) {
      perRecipient = inrPaiseToUsdCents(PAYOUT_FLAT_FEE_INR_PAISE, req.usdToInrMicro);
    } else {
      // `INVALID_FX_RATE` is already pushed above; this marks the fee itself as
      // unpriceable so no caller can mistake 0 for a real quote.
      errors.push("PAYOUT_FLAT_FX_REQUIRED");
    }
    payoutFlatUsd = (perRecipient > 0n ? perRecipient : 0n) * BigInt(Math.max(0, recipients));
    gasUsd = gasUsd * BigInt(Math.max(0, recipients));
  }

  // ---- totals ----
  const totalFees = gasUsd + liquidityUsd + swapPartnerUsd + gatewayUsd + payoutFlatUsd;
  const variableFees = liquidityUsd + swapPartnerUsd + gatewayUsd;
  const netMerchant = isPayout ? gross : gross - variableFees - gasUsd;
  const merchantTotalDebit = isPayout ? gross + totalFees : undefined;
  if (!isPayout && netMerchant < 0n) errors.push("FEES_EXCEED_GROSS");

  // ---- dynamic minimum (gas can never eat the payment) ----
  const effectiveVariableBps =
    (isSwap ? SWAP_PARTNER_BPS : 0n) +
    (chargeGateway && (req.plan === "PRO" || chargeableInr > 0n) ? GATEWAY_BPS : 0n);
  const minNet = isPayout ? 0n : req.minimumNetUsdCents ?? MIN_NET_MERCHANT_USD_CENTS;
  const fixedCosts = gasUsd + liquidityUsd + payoutFlatUsd;
  let requiredMinimum = 1n;
  try {
    const netBased =
      effectiveVariableBps >= BPS
        ? 0n
        : ceilDiv((minNet + fixedCosts) * BPS, BPS - effectiveVariableBps);
    const gasBased = gasUsd * GAS_SAFETY_MULTIPLE;
    requiredMinimum = maxBig(netBased, gasBased, 1n);
  } catch {
    requiredMinimum = gasUsd * GAS_SAFETY_MULTIPLE + 1n;
  }
  const minimumApplied = gross >= requiredMinimum;
  if (!minimumApplied) warnings.push("AMOUNT_BELOW_DYNAMIC_MINIMUM");

  // ---- line items (always all categories, zero where not applicable) ----
  const lineItems: FeeLineItem[] = [
    {
      code: "NETWORK_GAS",
      label: "Blockchain network gas fee",
      category: "NETWORK_GAS",
      amount: usd(gasUsd),
      payer: "CUSTOMER",
      note: isPayout ? `gas × ${recipients} recipient(s)` : "paid to the network, not to us",
    },
    {
      code: "THIRD_PARTY_LIQUIDITY",
      label: "Third-party liquidity / DEX cost",
      category: "THIRD_PARTY_LIQUIDITY",
      amount: usd(liquidityUsd),
      payer: "CUSTOMER",
      note: isSwap ? "provider spread + price impact" : "not applicable",
    },
    {
      code: "SWAP_PARTNER",
      label: "Swap partner fee (0.30%)",
      category: "SWAP_PARTNER",
      amount: usd(swapPartnerUsd),
      payer: "CUSTOMER",
      note: isSwap ? "transparent, itemized" : "not applicable",
    },
    {
      code: "GATEWAY",
      label:
        req.plan === "PRO"
          ? "Gateway fee (Pro 0.30%)"
          : "Gateway fee (Free tier — 0% within ₹5L, 0.30% on excess)",
      category: "GATEWAY",
      amount: usd(gatewayUsd),
      amountInr: inr(
        chargeGateway && chargeableInr > 0n ? applyBps(chargeableInr, GATEWAY_BPS) : 0n,
      ),
      payer: "MERCHANT",
      note: gatewayApplies ? undefined : "payouts use the flat fee instead",
    },
    {
      code: "PAYOUT_FLAT",
      label: "Mass-payout flat fee (₹10 per recipient, quote-time FX)",
      category: "PAYOUT_FLAT",
      amount: usd(payoutFlatUsd),
      amountInr: inr(PAYOUT_FLAT_FEE_INR_PAISE * BigInt(Math.max(0, recipients))),
      payer: "MERCHANT",
      note: isPayout ? `${recipients} recipient(s)` : "not applicable",
    },
  ];

  // ---- human-readable receipt ----
  const expiresAt = iso(new Date(expiresAtMs));
  const humanReadable = [
    `Gross amount: ${fmtUsd(gross)}`,
    `Blockchain network gas: ${fmtUsd(gasUsd)}`,
    `Third-party liquidity/DEX: ${fmtUsd(liquidityUsd)}`,
    `Swap partner fee (0.30%): ${fmtUsd(swapPartnerUsd)}`,
    `Gateway fee: ${fmtUsd(gatewayUsd)}`,
    `Payout flat fee: ${fmtUsd(payoutFlatUsd)} (${fmtInr(PAYOUT_FLAT_FEE_INR_PAISE * BigInt(Math.max(0, recipients)))})`,
    `Total fees: ${fmtUsd(totalFees)}`,
    isPayout
      ? `Recipients receive: ${fmtUsd(gross)} · Merchant total debit: ${fmtUsd(gross + totalFees)}`
      : `Merchant receives: ${fmtUsd(netMerchant)}`,
    `Dynamic minimum for this route: ${fmtUsd(requiredMinimum)}`,
    `Free-tier allowance before this invoice: ${fmtInr(remainingFreeInr)}`,
    `Free-tier allowance after this invoice: ${fmtInr(remainingFreeAfterInr)}`,
    `Quote valid until: ${expiresAt}`,
  ];

  const valid = errors.length === 0 && minimumApplied;

  return {
    version: "1.0",
    quoteId: newQuoteId(),
    createdAt: iso(now),
    expiresAt,
    merchantId: req.merchantId,
    plan: req.plan,
    intent: req.intent,
    chain: String(req.chain),
    valid,
    errors,
    warnings,
    asset: { from: req.fromAsset, to: req.toAsset },
    gross: usd(gross),
    fiat: {
      currency: "INR",
      usdToInr: formatMinor(req.usdToInrMicro, 6, ""),
      usdToInrMicro: req.usdToInrMicro.toString(),
    },
    volume: {
      capInr: inr(FREE_MONTHLY_CAP_INR_PAISE),
      usedInr: inr(usedInr),
      remainingFreeInr: inr(remainingFreeInr),
      remainingFreeAfterInr: inr(remainingFreeAfterInr),
      chargeableInr: inr(chargeableInr),
    },
    lineItems,
    totals: {
      networkGasFee: usd(gasUsd),
      thirdPartyLiquidityFee: usd(liquidityUsd),
      swapPartnerFee: usd(swapPartnerUsd),
      gatewayFee: usd(gatewayUsd),
      payoutFlatFee: usd(payoutFlatUsd),
      totalFees: usd(totalFees),
      netMerchantAmount: usd(netMerchant),
      merchantTotalDebit: merchantTotalDebit !== undefined ? usd(merchantTotalDebit) : undefined,
    },
    direction: isPayout ? "DEBIT" : "CREDIT",
    minimum: {
      required: usd(requiredMinimum),
      applied: minimumApplied,
      reason: minimumApplied ? undefined : "AMOUNT_BELOW_DYNAMIC_MINIMUM",
    },
    rounding: "FEES_UP_NET_DOWN",
    sources: {
      gasOracle: "injected",
      swapProvider: swapQuote?.provider,
      swapQuoteId: swapQuote?.quoteId,
      fx: "request",
    },
    humanReadable,
  };
}

/** Sum of the itemized fees, in USD cents — used by tests/reconciliation. */
export function sumLineItems(dto: FeeBreakdownDTO): bigint {
  return dto.lineItems.reduce((sum, item) => sum + BigInt(item.amount.minor), 0n);
}