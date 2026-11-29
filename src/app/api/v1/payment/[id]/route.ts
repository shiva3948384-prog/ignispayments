import { NextRequest, NextResponse } from "next/server";
import {
  authenticateApiRequest,
  toErrorResponse,
  ApiError,
} from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { serializePayment, baseUrlFrom } from "@/lib/payments";

// GET /api/v1/payment/{id}
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await authenticateApiRequest(req);
    const { id } = await ctx.params;

    const payment = await prisma.payment.findFirst({
      where: { id, merchantId: auth.merchantId },
    });
    if (!payment) {
      throw new ApiError(404, "NOT_FOUND", "Payment not found.");
    }

    return NextResponse.json(serializePayment(payment, baseUrlFrom(req)));
  } catch (err) {
    return toErrorResponse(err);
  }
}