// Refund requests (merchant -> buyer), mirroring the refund surface of
// NOWPayments and Cryptomus.
//
// A refund is itself a custodial USDT-BEP20 payout: the merchant asks for it
// here, the operator broadcasts the transfer, then marks the request paid (or
// rejected) from the admin console. All amounts in this module are USDT with
// 18 decimals, matching the merchant settlement ledger.

import type { Payment, Refund } from "@prisma/client";

import { ApiError } from "./api-auth";
import { prisma } from "./db";
import { getMerchantSettlement, isBep20Address, settlementDecimals } from "./settlement";
import { formatUnits, parseUnits } from "./units";

/**
 * Statuses of a payment that can still be refunded.
 *
 * Only `finished` invoices are credited to the merchant's USDT ledger (see
 * `getMerchantSettlement`), so only those can be refunded against that balance.
 * Overpaid/underpaid invoices are settled manually by the operator off-ledger.
 */
const REFUNDABLE_PAYMENT_STATUSES = new Set(["finished"]);

/** Refund states that reserve part of the merchant's balance. */
const RESERVING_REFUND_STATUSES = ["pending", "processing", "paid"] as const;
const OUTSTANDING_REFUND_STATUSES = ["pending", "processing"] as const;

function decimals(): number {
  return settlementDecimals();
}

function toUnits(value: string | null | undefined): bigint {
  if (!value) return 0n;
  try {
    return parseUnits(value, decimals());
  } catch {
    return 0n;
  }
}

/** How much of this payment is still refundable (net of already-paid refunds). */
export function refundableUnits(payment: Pick<Payment, "netAmount" | "refundedAmount">): bigint {
  const net = toUnits(payment.netAmount);
  const paid = toUnits(payment.refundedAmount);
  return net > paid ? net - paid : 0n;
}

export type CreateRefundInput = {
  merchantId: string;
  paymentId: string;
  /** USDT amount; omit for a full refund of the remaining balance. */
  amount?: string | number;
  /** USDT-BEP20 address to send the refund to. */
  address: string;
  reason?: string;
};

/**
 * Create a refund request.
 *
 * Over-refunding is impossible: the amount is capped by the payment's net
 * credit minus refunds already paid minus refunds still pending/processing.
 */
export async function createRefund(input: CreateRefundInput): Promise<Refund> {
  const payment = await prisma.payment.findFirst({
    where: { id: input.paymentId, merchantId: input.merchantId },
  });
  if (!payment) {
    throw new ApiError(404, "NOT_FOUND", "Payment not found.");
  }
  if (!REFUNDABLE_PAYMENT_STATUSES.has(payment.status)) {
    throw new ApiError(
      409,
      "NOT_REFUNDABLE",
      `A payment in status "${payment.status}" cannot be refunded.`,
    );
  }

  const address = input.address.trim();
  if (!isBep20Address(address)) {
    throw new ApiError(
      400,
      "INVALID_ADDRESS",
      "Refunds are paid in USDT-BEP20. Provide a valid 0x + 40 hex address.",
    );
  }

  const remaining = refundableUnits(payment);
  if (remaining <= 0n) {
    throw new ApiError(409, "ALREADY_REFUNDED", "This payment has already been fully refunded.");
  }

  // Refunds already requested but not yet paid still reserve funds.
  const outstanding = await prisma.refund.findMany({
    where: {
      paymentId: payment.id,
      status: { in: [...OUTSTANDING_REFUND_STATUSES] },
    },
    select: { amount: true },
  });
  let reserved = 0n;
  for (const r of outstanding) reserved += toUnits(r.amount);

  const available = remaining > reserved ? remaining - reserved : 0n;
  if (available <= 0n) {
    throw new ApiError(
      409,
      "REFUND_IN_PROGRESS",
      "The full refundable amount is already pending or processing.",
    );
  }

  let units = available;
  if (input.amount !== undefined) {
    try {
      units = parseUnits(String(input.amount), decimals());
    } catch {
      throw new ApiError(400, "INVALID_AMOUNT", "Refund amount is not a valid number.");
    }
    if (units <= 0n) {
      throw new ApiError(400, "INVALID_AMOUNT", "Refund amount must be greater than zero.");
    }
    if (units > available) {
      throw new ApiError(
        400,
        "AMOUNT_TOO_HIGH",
        `At most ${formatUnits(available, decimals())} USDT can be refunded on this payment.`,
      );
    }
  }

  // Refunds are paid out of the merchant's withdrawable balance (not just this
  // one invoice), so a merchant cannot refund money they already withdrew. This
  // keeps the ledger from going negative and the operator from fronting funds.
  const settlement = await getMerchantSettlement(input.merchantId);
  const wallet = parseUnits(settlement.available, decimals());
  if (units > wallet) {
    throw new ApiError(
      409,
      "INSUFFICIENT_BALANCE",
      `Your available balance is ${formatUnits(wallet, decimals())} USDT. ` +
        `Wait for pending funds to settle or withdraw less before refunding.`,
    );
  }

  return prisma.refund.create({
    data: {
      merchantId: input.merchantId,
      paymentId: payment.id,
      amount: formatUnits(units, decimals()),
      address,
      reason: input.reason?.trim() || null,
    },
  });
}

/**
 * Mark a refund paid (operator broadcast the transfer) and record the amount on
 * the payment. Returns the refund and the updated payment so the caller can fire
 * the `payment.refunded` webhook.
 */
export async function markRefundPaid(
  refund: Refund,
  txid?: string | null,
): Promise<{ refund: Refund; payment: Payment }> {
  if (refund.status === "paid") {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: refund.paymentId } });
    return { refund, payment };
  }
  if (refund.status === "rejected" || refund.status === "failed") {
    throw new ApiError(409, "REFUND_CLOSED", `Refund is already ${refund.status}.`);
  }

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: refund.paymentId } });
  const nextRefunded = toUnits(payment.refundedAmount) + toUnits(refund.amount);
  // A fully refunded invoice is terminal: mark it `refunded` so the checkout and
  // dashboard show the truth and the watcher stops scanning it. Partial refunds
  // leave the payment `finished`.
  const fullyRefunded = nextRefunded >= toUnits(payment.netAmount);

  const [updatedRefund, updatedPayment] = await Promise.all([
    prisma.refund.update({
      where: { id: refund.id },
      data: {
        status: "paid",
        txid: txid?.trim() || null,
        processedAt: new Date(),
      },
    }),
    prisma.payment.update({
      where: { id: payment.id },
      data: {
        refundedAmount: formatUnits(nextRefunded, decimals()),
        ...(fullyRefunded ? { status: "refunded" } : {}),
      },
    }),
  ]);

  return { refund: updatedRefund, payment: updatedPayment };
}

export function serializeRefund(r: Refund) {
  return {
    refund_id: r.id,
    payment_id: r.paymentId,
    amount: r.amount,
    currency: "USDT",
    network: "BEP20",
    address: r.address,
    status: r.status,
    txid: r.txid,
    reason: r.reason,
    created_at: r.createdAt.toISOString(),
    updated_at: r.updatedAt.toISOString(),
    processed_at: r.processedAt ? r.processedAt.toISOString() : null,
  };
}

export { RESERVING_REFUND_STATUSES };