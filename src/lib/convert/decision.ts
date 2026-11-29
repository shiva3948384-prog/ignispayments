// When is it safe to auto-convert a deposit into USDT-BEP20?
//
// The gateway charges the buyer a small gas + swap buffer. Moving a deposit to
// the settlement chain costs real money (bridge + swap + gas), and the cost
// does not shrink with the invoice — a $0.50 deposit costs about the same to
// convert as a $500 one. This pure decision keeps two promises:
//   * dust is never chased (the transfer would cost more than it moves), and
//   * the buyer's collected buffer must cover the conversion cost, so the
//     operator never has to pay out of pocket for a single invoice.
//
// Anything that fails the check is held (still credited to the merchant) and
// converted by hand from the admin console, ideally batched, where the fixed
// cost is shared across many deposits.

export type ConvertDecision = {
  action: "convert" | "hold";
  reason: string;
};

export function autoConvertDecision(args: {
  /** Deposit value in USD. */
  valueUsd: number;
  /** Never auto-convert below this (USD). */
  minUsd: number;
  /** Gas + swap fees the buyer already paid, in USD. */
  feeBufferUsd: number;
  /** Estimated conversion cost in USD (bridge + swap + gas). */
  costUsd: number;
}): ConvertDecision {
  const { valueUsd, minUsd, feeBufferUsd, costUsd } = args;

  if (!Number.isFinite(valueUsd) || valueUsd <= 0) {
    return { action: "hold", reason: "Zero-value deposit." };
  }
  if (valueUsd < minUsd) {
    return { action: "hold", reason: `Below the $${minUsd} auto-convert minimum.` };
  }
  if (costUsd > 0 && feeBufferUsd + 1e-9 < costUsd) {
    return {
      action: "hold",
      reason:
        `Collected buffer $${feeBufferUsd.toFixed(4)} does not cover the ` +
        `~$${costUsd.toFixed(4)} conversion cost.`,
    };
  }
  return { action: "convert", reason: "Worth converting now." };
}
