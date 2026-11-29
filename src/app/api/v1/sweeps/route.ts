import { NextRequest } from "next/server";

import { authenticateApiRequest, apiHandler } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { serializeSweep } from "@/lib/sweep";

// GET /api/v1/sweeps?status=&payment_id=&limit=&offset=
export const GET = apiHandler(async (req: NextRequest) => {
  const auth = await authenticateApiRequest(req);
  const sp = req.nextUrl.searchParams;

  const status = sp.get("status") ?? undefined;
  const paymentId = sp.get("payment_id") ?? undefined;
  const limit = Math.min(Math.max(parseInt(sp.get("limit") ?? "50", 10) || 50, 1), 100);
  const offset = Math.max(parseInt(sp.get("offset") ?? "0", 10) || 0, 0);

  const where = {
    merchantId: auth.merchantId,
    ...(status ? { status } : {}),
    ...(paymentId ? { paymentId } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.sweep.count({ where }),
    prisma.sweep.findMany({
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
    sweeps: rows.map(serializeSweep),
  };
});
