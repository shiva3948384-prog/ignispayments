import { NextRequest, NextResponse } from "next/server";

import { authenticateApiRequest, toErrorResponse, ApiError } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { serializePaymentLink } from "@/lib/payment-links";
import { baseUrlFrom } from "@/lib/payments";

// GET /api/v1/payment-link/{id}
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await authenticateApiRequest(req);
    const { id } = await ctx.params;

    const link = await prisma.paymentLink.findFirst({
      where: { id, merchantId: auth.merchantId },
    });
    if (!link) throw new ApiError(404, "NOT_FOUND", "Payment link not found.");

    return NextResponse.json(serializePaymentLink(link, baseUrlFrom(req)));
  } catch (err) {
    return toErrorResponse(err);
  }
}