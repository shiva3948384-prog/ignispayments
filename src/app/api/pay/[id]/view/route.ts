import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { buildCheckoutView } from "@/lib/checkout-view";
import { rateLimit, clientIp } from "@/lib/ratelimit";

// GET /api/pay/{id}/view — the full hosted-checkout payload.
//
// The page shell fetches this instead of querying the database in the OpenNext
// server runtime. This keeps the checkout on the same edge DB client as the
// status and select endpoints.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const rl = rateLimit(`pay-view:${clientIp(req)}`, 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const { id } = await ctx.params;

  const payment = await prisma.payment
    .findUnique({ where: { id } })
    .catch(() => null);
  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  const merchant = await prisma.merchant
    .findUnique({ where: { id: payment.merchantId }, select: { name: true } })
    .catch(() => null);

  const view = await buildCheckoutView(payment, merchant?.name ?? null);
  return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
}
