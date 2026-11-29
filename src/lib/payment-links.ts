import type { PaymentLink } from "@prisma/client";

import { ApiError } from "./api-auth";
import { prisma } from "./db";
import { MIN_INVOICE_USD, normalizeAmount, resolveCurrency } from "./payments";
import { isAllowedOutboundUrl } from "./urls";
import { parseUnits } from "./units";

const USD_DECIMALS = 18;

export type CreatePaymentLinkInput = {
  merchantId: string;
  amount: string | number;
  title?: string;
  description?: string;
  currency?: string;
  successUrl?: string;
  cancelUrl?: string;
  callbackUrl?: string;
};

function safeUrl(value: string | undefined, field: string): string | null {
  if (!value || !value.trim()) return null;
  const url = value.trim();
  if (!isAllowedOutboundUrl(url)) {
    throw new ApiError(
      400,
      "INVALID_URL",
      `${field} must be a public http(s) URL (private/internal hosts are not allowed).`,
    );
  }
  return url;
}

export async function createPaymentLink(
  input: CreatePaymentLinkInput,
): Promise<PaymentLink> {
  const amount = normalizeAmount(input.amount, USD_DECIMALS);
  if (parseUnits(amount, USD_DECIMALS) < parseUnits(MIN_INVOICE_USD, USD_DECIMALS)) {
    throw new ApiError(
      400,
      "AMOUNT_TOO_LOW",
      `The minimum payment link amount is $${MIN_INVOICE_USD}.`,
    );
  }

  // Validate the optional fixed pay coin up front so the public link can never
  // be created in a state that always fails when the buyer continues.
  let currency: string | null = null;
  if (input.currency && input.currency.trim()) {
    currency = resolveCurrency(input.currency.trim()).id;
  }

  return prisma.paymentLink.create({
    data: {
      merchantId: input.merchantId,
      amount,
      title: input.title?.trim() || null,
      description: input.description?.trim() || null,
      currency,
      successUrl: safeUrl(input.successUrl, "success_url"),
      cancelUrl: safeUrl(input.cancelUrl, "cancel_url"),
      callbackUrl: safeUrl(input.callbackUrl, "callback_url"),
    },
  });
}

export function serializePaymentLink(link: PaymentLink, baseUrl: string) {
  return {
    link_id: link.id,
    url: `${baseUrl}/link/${link.id}`,
    amount: link.amount,
    currency: "USD",
    title: link.title,
    description: link.description,
    pay_currency: link.currency,
    success_url: link.successUrl,
    cancel_url: link.cancelUrl,
    callback_url: link.callbackUrl,
    active: link.active,
    created_at: link.createdAt.toISOString(),
  };
}