import { NextRequest } from "next/server";

import { authenticateApiRequest, apiHandler } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { serializePaymentLink } from "@/lib/payment-links";
import { baseUrlFrom } from "@/lib/payments";

// GET /api/v1/payment-links?limit=&offset=
export const GET = apiHandler(async (req: NextRequest) => {
  const auth = await authenticateApiRequest(req);
  const sp = req.nextUrl.searchParams;
  const limit = Math.min(Math.max(parseInt(sp.get("limit") ?? "50", 10) || 50, 1), 100);
  const offset = Math.max(parseInt(sp.get("offset") ?? "0", 10) || 0, 0);

  const where = { merchantId: auth.merchantId };
  const [total, rows] = await Promise.all([
    prisma.paymentLink.count({ where }),
    prisma.paymentLink.findMany({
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
    links: rows.map((l) => serializePaymentLink(l, base)),
  };
});