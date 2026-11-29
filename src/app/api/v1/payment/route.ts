import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateApiRequest, apiHandler, ApiError } from "@/lib/api-auth";
import { isAllowedOutboundUrl } from "@/lib/urls";
import { isBep20Address } from "@/lib/settlement";
import {
  createPayment,
  serializePayment,
  baseUrlFrom,
} from "@/lib/payments";

const SafeUrl = z
  .string()
  .trim()
  .url()
  .max(2000)
  .refine(isAllowedOutboundUrl, {
    message: "Must be a public http(s) URL (private/internal hosts are not allowed).",
  });

const CreateSchema = z.object({
  // The merchant's price, in USD (settled as USDT).
  amount: z.union([z.string(), z.number()]),
  // Coin the buyer pays with. Omit to let the buyer choose on the checkout
  // (it defaults to USDT-BEP20 and can be switched before any funds arrive).
  currency: z.string().min(1).optional(),
  network: z.string().min(1).optional(),
  order_id: z.string().max(190).optional(),
  order_description: z.string().max(500).optional(),
  description: z.string().max(500).optional(),
  callback_url: SafeUrl.optional(),
  success_url: SafeUrl.optional(),
  // Alias for success_url (many platforms call it return_url).
  return_url: SafeUrl.optional(),
  cancel_url: SafeUrl.optional(),
  partially_paid_url: SafeUrl.optional(),
  // Optional USDT-BEP20 address the buyer wants refunds sent to.
  refund_address: z.string().max(200).optional(),
  expires_in: z.number().int().positive().optional(),
});

// POST /api/v1/payment
export const POST = apiHandler(async (req: NextRequest) => {
  const auth = await authenticateApiRequest(req);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  const parsed = CreateSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(
      400,
      "VALIDATION",
      parsed.error.issues[0]?.message ?? "Invalid request body.",
    );
  }

  const refundAddress = parsed.data.refund_address?.trim();
  if (refundAddress && !isBep20Address(refundAddress)) {
    throw new ApiError(
      400,
      "INVALID_REFUND_ADDRESS",
      "refund_address must be a USDT-BEP20 address (0x + 40 hex).",
    );
  }

  const { payment } = await createPayment({
    merchantId: auth.merchantId,
    amount: parsed.data.amount,
    currency: parsed.data.currency,
    network: parsed.data.network,
    orderId: parsed.data.order_id,
    callbackUrl: parsed.data.callback_url,
    successUrl: parsed.data.success_url ?? parsed.data.return_url,
    description: parsed.data.order_description ?? parsed.data.description,
    cancelUrl: parsed.data.cancel_url,
    partiallyPaidUrl: parsed.data.partially_paid_url,
    refundAddress,
    expiresIn: parsed.data.expires_in,
  });

  return serializePayment(payment, baseUrlFrom(req));
});