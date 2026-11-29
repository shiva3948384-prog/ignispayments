import { NextRequest } from "next/server";

import { authenticateApiRequest, apiHandler } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { serializeRefund } from "@/lib/refunds";

// GET /api/v1/refunds?payment_id=&status=&limit=&offset=
export const GET = apiHandler(async (req: NextRequest) => {
  const auth = await authenticateApiRequest(req);
  const sp = req.nextUrl.searchParams;

  const paymentId = sp.get("payment_id") ?? undefined;
  const status = sp.get("status") ?? undefined;
  const limit = Math.min(Math.max(parseInt(sp.get("limit") ?? "50", 10) || 50, 1), 100);
  const offset = Math.max(parseInt(sp.get("offset") ?? "0", 10) || 0, 0);

  const where = {
    merchantId: auth.merchantId,
    ...(paymentId ? { paymentId } : {}),
    ...(status ? { status } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.refund.count({ where }),
    prisma.refund.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
  ]);

  return {
    total,
    limit,
    offset,
    refunds: rows.map(serializeRefund),
  };
});