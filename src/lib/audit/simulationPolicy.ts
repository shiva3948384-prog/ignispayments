// =============================================================================
// AUDIT-ONLY — canonical selected-policy simulator. NOT wired into the live app.
// =============================================================================
//
// This module is the *isolated* implementation of the policy the operator asked
// us to validate. It deliberately does NOT import the live legacy values:
//
//   live legacy              | selected policy (this module)
//   -------------------------|----------------------------------------------
//   5% withdrawal commission | 0% withdrawal commission
//   0.50% swap fee           | 0.30% swap-partner fee, charged once
//   fixed $0.01 gas          | live/estimated gas, itemised per chain
//   hard-coded email exemption | no account exemption in the policy
//   duplicate commissions    | one mechanism per money movement
//
// Everything is integer minor units (bigint). No floats. Fees round UP, net
// rounds DOWN. The live modules (src/lib/settlement.ts, src/lib/pricing.ts) are
// unchanged on purpose: production pricing is not modified by this audit.

export const BPS = 10_000n;

/** ₹5,00,000 in paise. */
export const FREE_MONTHLY_CAP_INR_PAISE = 50_000_000n;
/** 0.30%. */
export const GATEWAY_BPS = 30n;
/** 0.30% — the single swap mechanism. */
export const SWAP_PARTNER_BPS = 30n;
/** ₹699/month, PROVISIONAL (operator must confirm before activation). */
export const PRO_MONTHLY_FEE_INR_PAISE = 69_900n;
/** The ₹699 figure is explicitly awaiting operator confirmation. */
export const PRO_MONTHLY_FEE_PROVISIONAL = true;

/**
 * Tax is NOT determined. GST/TDS/VAT stay unverified until a qualified
 * professional rules on them. Do not replace these strings with rates.
 */
export const TAX_POLICY = {
  gst: "TAX_POLICY_UNVERIFIED",
  tds: "TAX_POLICY_UNVERIFIED",
  vat: "TAX_POLICY_UNVERIFIED",
} as const;
/** ₹10 per payout recipient. */
export const PAYOUT_FLAT_FEE_INR_PAISE = 1_000n;

/** Legacy live values, kept only so the audit can prove they are excluded. */
export const LEGACY_CONFLICTS = [
  {
    id: "LEGACY-WITHDRAWAL-5PCT",
    value: "500 bps (5%)",
    source: "src/lib/settlement.ts:25 COMMISSION_BPS",
  },
  {
    id: "LEGACY-SWAP-0.5PCT",
    value: "50 bps (0.50%)",
    source: "src/lib/settlement.ts:41 DEFAULT_SWAP_FEE_BPS",
  },
  {
    id: "LEGACY-FIXED-GAS-0.01",
    value: "$0.01 per invoice",
    source: "src/lib/pricing.ts:97 FIXED_GAS_USD",
  },
  {
    id: "LEGACY-EMAIL-EXEMPTION",
    value: "agarwalnaman240@gmail.com -> 0 bps",
    source: "src/lib/settlement.ts:32 ZERO_COMMISSION_EMAILS",
  },
  {
    id: "LEGACY-DUPLICATE-COMMISSION",
    value: "pay-in swap fee + withdrawal commission (+ proposed gateway)",
    source: "src/lib/settlement.ts, src/lib/pricing.ts, src/lib/fee/feeEngine.ts",
  },
] as const;

/** Ceiling division for non-negative bigints. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error("ceilDiv: divisor must be > 0");
  if (a <= 0n) return 0n;
  return (a + b - 1n) / b;
}

/** Fee rounds UP. */
export function applyBpsUp(amount: bigint, bps: bigint): bigint {
  if (amount <= 0n || bps <= 0n) return 0n;
  return ceilDiv(amount * bps, BPS);
}

/** 1 USD = fxMicro / 1e6 INR; floor to paise (never over-credit a buyer). */
export function usdCentsToInrPaise(usdCents: bigint, fxMicro: bigint): bigint {
  if (fxMicro <= 0n) throw new Error("fx rate must be > 0");
  return (usdCents * fxMicro) / 1_000_000n;
}

/** Inverse: paise -> USD cents, rounding the charge UP. */
export function inrPaiseToUsdCentsUp(inrPaise: bigint, fxMicro: bigint): bigint {
  if (fxMicro <= 0n) throw new Error("fx rate must be > 0");
  return ceilDiv(inrPaise * 1_000_000n, fxMicro);
}

export type Plan = "FREE" | "PRO";

export interface PayinFee {
  plan: Plan;
  grossUsdCents: bigint;
  invoiceInrPaise: bigint;
  usedInrPaise: bigint;
  remainingFreeInrPaise: bigint;
  chargeableInrPaise: bigint;
  gatewayInrPaise: bigint;
  gatewayUsdCents: bigint;
  netMerchantUsdCents: bigint;
}

/**
 * Pay-in gateway fee.
 *
 * FREE: 0% while cumulative monthly volume <= ₹5,00,000, then 0.30% on the
 *       excess only. The boundary is inclusive: volume exactly at the cap is
 *       still free; the first paise above it is chargeable.
 * PRO : 0.30% on the whole amount (₹699/month is billed separately).
 */
export function payinFee(args: {
  plan: Plan;
  grossUsdCents: bigint;
  usedInrPaise: bigint;
  fxMicro: bigint;
}): PayinFee {
  const { plan, grossUsdCents, fxMicro } = args;
  if (grossUsdCents <= 0n) throw new Error("gross must be positive");
  const used = args.usedInrPaise > 0n ? args.usedInrPaise : 0n;
  const invoiceInrPaise = usdCentsToInrPaise(grossUsdCents, fxMicro);

  if (plan === "PRO") {
    const gatewayInrPaise = applyBpsUp(invoiceInrPaise, GATEWAY_BPS);
    const gatewayUsdCents = inrPaiseToUsdCentsUp(gatewayInrPaise, fxMicro);
    return {
      plan,
      grossUsdCents,
      invoiceInrPaise,
      usedInrPaise: used,
      remainingFreeInrPaise: 0n,
      chargeableInrPaise: invoiceInrPaise,
      gatewayInrPaise,
      gatewayUsdCents,
      netMerchantUsdCents: grossUsdCents - gatewayUsdCents,
    };
  }

  const remainingFreeInrPaise =
    used >= FREE_MONTHLY_CAP_INR_PAISE ? 0n : FREE_MONTHLY_CAP_INR_PAISE - used;
  const freePart =
    invoiceInrPaise < remainingFreeInrPaise ? invoiceInrPaise : remainingFreeInrPaise;
  const chargeableInrPaise = invoiceInrPaise - freePart;
  const gatewayInrPaise = applyBpsUp(chargeableInrPaise, GATEWAY_BPS);
  const gatewayUsdCents = inrPaiseToUsdCentsUp(gatewayInrPaise, fxMicro);
  return {
    plan,
    grossUsdCents,
    invoiceInrPaise,
    usedInrPaise: used,
    remainingFreeInrPaise,
    chargeableInrPaise,
    gatewayInrPaise,
    gatewayUsdCents,
    netMerchantUsdCents: grossUsdCents - gatewayUsdCents,
  };
}

export interface SwapFee {
  partnerUsdCents: bigint;
  gatewayUsdCents: bigint;
  totalVariableUsdCents: bigint;
}

/**
 * Swap fee: EXACTLY ONE 0.30% mechanism. The partner fee is the fee; the
 * gateway fee is zero on a swap. (Charging both would be 0.60%.)
 */
export function swapFee(grossUsdCents: bigint): SwapFee {
  const partnerUsdCents = applyBpsUp(grossUsdCents, SWAP_PARTNER_BPS);
  return {
    partnerUsdCents,
    gatewayUsdCents: 0n,
    totalVariableUsdCents: partnerUsdCents,
  };
}

export interface WithdrawalFee {
  commissionBps: 0n;
  feeMinor: 0n;
  netMinor: bigint;
}

/** Withdrawals carry no percentage commission in the selected policy. */
export function withdrawalFee(grossMinor: bigint): WithdrawalFee {
  if (grossMinor < 0n) throw new Error("gross must be >= 0");
  return { commissionBps: 0n, feeMinor: 0n, netMinor: grossMinor };
}

/** ₹10 -> USD cents at the explicit FX rate, rounded UP (never undercharge). */
export function payoutFlatUsdCents(fxMicro: bigint): bigint {
  return inrPaiseToUsdCentsUp(PAYOUT_FLAT_FEE_INR_PAISE, fxMicro);
}

export interface PayoutFee {
  recipients: number;
  flatInrPaise: bigint;
  flatUsdCents: bigint;
  gasUsdCents: bigint;
  swapPartnerUsdCents: bigint;
  liquidityUsdCents: bigint;
  /** Principal + every fee. */
  totalDebitUsdCents: bigint;
}

/**
 * Mass-payout receipt: ₹10/recipient + variable gas (+ swap partner/liquidity
 * only when an exchange actually happens). No commission, no hidden spread.
 */
export function payoutFee(args: {
  principalUsdCents: bigint;
  recipients: number;
  gasUsdCentsPerRecipient: bigint;
  fxMicro: bigint;
  crossCurrency?: boolean;
  liquidityUsdCents?: bigint;
}): PayoutFee {
  const recipients = Math.max(0, Math.floor(args.recipients));
  const flatInrPaise = PAYOUT_FLAT_FEE_INR_PAISE * BigInt(recipients);
  const perRecipientUsd = payoutFlatUsdCents(args.fxMicro);
  const flatUsdCents = perRecipientUsd * BigInt(recipients);
  const gasUsdCents =
    (args.gasUsdCentsPerRecipient > 0n ? args.gasUsdCentsPerRecipient : 0n) *
    BigInt(recipients);
  const swapPartnerUsdCents = args.crossCurrency
    ? applyBpsUp(args.principalUsdCents, SWAP_PARTNER_BPS)
    : 0n;
  const liquidityUsdCents =
    args.crossCurrency && args.liquidityUsdCents && args.liquidityUsdCents > 0n
      ? args.liquidityUsdCents
      : 0n;
  const totalDebitUsdCents =
    args.principalUsdCents +
    flatUsdCents +
    gasUsdCents +
    swapPartnerUsdCents +
    liquidityUsdCents;
  return {
    recipients,
    flatInrPaise,
    flatUsdCents,
    gasUsdCents,
    swapPartnerUsdCents,
    liquidityUsdCents,
    totalDebitUsdCents,
  };
}