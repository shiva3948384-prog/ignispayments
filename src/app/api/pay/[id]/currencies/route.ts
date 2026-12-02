import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { currenciesForNetwork } from "@/lib/checkout-networks";
import { rateLimit, clientIp } from "@/lib/ratelimit";

// GET /api/pay/{id}/currencies?network=xrp
//
// The checkout ships only the network list; this returns the currencies for the
// network the buyer selected. Keeps the initial edge render small.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const rl = rateLimit(`pay-currencies:${clientIp(req)}`, 240, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const { id } = await ctx.params;
  const network = (req.nextUrl.searchParams.get("network") ?? "").trim().toLowerCase();
  if (!network) {
    return NextResponse.json({ error: "network is required." }, { status: 400 });
  }

  const payment = await prisma.payment
    .findUnique({ where: { id }, select: { id: true } })
    .catch(() => null);
  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  return NextResponse.json(
    { currencies: currenciesForNetwork(network) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
