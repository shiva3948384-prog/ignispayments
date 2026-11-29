import { NextRequest, NextResponse } from "next/server";

import { authenticateApiRequest, toErrorResponse, ApiError } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { serializeRefund } from "@/lib/refunds";

// GET /api/v1/refund/{id}
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await authenticateApiRequest(req);
    const { id } = await ctx.params;

    const refund = await prisma.refund.findFirst({
      where: { id, merchantId: auth.merchantId },
    });
    if (!refund) throw new ApiError(404, "NOT_FOUND", "Refund not found.");

    return NextResponse.json(serializeRefund(refund));
  } catch (err) {
    return toErrorResponse(err);
  }
}