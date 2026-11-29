import { NextRequest } from "next/server";
import { z } from "zod";

import { authenticateApiRequest, apiHandler, ApiError } from "@/lib/api-auth";
import { createRefund, serializeRefund } from "@/lib/refunds";

const CreateSchema = z.object({
  payment_id: z.string().min(1),
  // Omit to refund the full remaining amount.
  amount: z.union([z.string(), z.number()]).optional(),
  // USDT-BEP20 address that receives the refund.
  address: z.string().min(1),
  reason: z.string().max(500).optional(),
});

// POST /api/v1/refund — request a (partial or full) refund of a paid invoice.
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

  const refund = await createRefund({
    merchantId: auth.merchantId,
    paymentId: parsed.data.payment_id,
    amount: parsed.data.amount,
    address: parsed.data.address,
    reason: parsed.data.reason,
  });

  return serializeRefund(refund);
});