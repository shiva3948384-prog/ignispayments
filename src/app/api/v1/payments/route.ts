import { NextRequest } from "next/server";
import { authenticateApiRequest, apiHandler } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { serializePayment, baseUrlFrom } from "@/lib/payments";

// GET /api/v1/payments?status=&order_id=&limit=&offset=
export const GET = apiHandler(async (req: NextRequest) => {
  const auth = await authenticateApiRequest(req);
  const sp = req.nextUrl.searchParams;

  const status = sp.get("status") ?? undefined;
  const orderId = sp.get("order_id") ?? undefined;
  const limit = Math.min(Math.max(parseInt(sp.get("limit") ?? "50", 10) || 50, 1), 100);
  const offset = Math.max(parseInt(sp.get("offset") ?? "0", 10) || 0, 0);

  const where = {
    merchantId: auth.merchantId,
    ...(status ? { status } : {}),
    ...(orderId ? { orderId } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
  ]);

  const base = baseUrlFrom(req);
  return {
    total,
    limit,
    offset,
    payments: rows.map((p) => serializePayment(p, base)),
  };
});