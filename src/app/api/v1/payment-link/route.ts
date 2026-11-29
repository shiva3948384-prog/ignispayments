import { NextRequest } from "next/server";
import { z } from "zod";

import { authenticateApiRequest, apiHandler, ApiError } from "@/lib/api-auth";
import {
  createPaymentLink,
  serializePaymentLink,
} from "@/lib/payment-links";
import { baseUrlFrom } from "@/lib/payments";

const CreateSchema = z.object({
  amount: z.union([z.string(), z.number()]),
  title: z.string().max(140).optional(),
  description: z.string().max(500).optional(),
  currency: z.string().max(40).optional(),
  success_url: z.string().max(2000).optional(),
  cancel_url: z.string().max(2000).optional(),
  callback_url: z.string().max(2000).optional(),
});

// POST /api/v1/payment-link -> create a reusable hosted payment link.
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

  const link = await createPaymentLink({
    merchantId: auth.merchantId,
    amount: parsed.data.amount,
    title: parsed.data.title,
    description: parsed.data.description,
    currency: parsed.data.currency,
    successUrl: parsed.data.success_url,
    cancelUrl: parsed.data.cancel_url,
    callbackUrl: parsed.data.callback_url,
  });

  return serializePaymentLink(link, baseUrlFrom(req));
});