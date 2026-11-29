import { NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { createPayment } from "@/lib/payments";

export const dynamic = "force-dynamic";

// POST /link/{id}/start — mint a fresh invoice for a payment link and send the
// buyer straight to the hosted checkout. The link page itself never creates an
// invoice (so bots/refreshes cannot flood the database).
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

  const link = await prisma.paymentLink.findUnique({ where: { id } });
  if (!link || !link.active) {
    return NextResponse.redirect(new URL(`/link/${id}?error=1`, req.url), 303);
  }

  try {
    const { payment } = await createPayment({
      merchantId: link.merchantId,
      amount: link.amount,
      currency: link.currency ?? undefined,
      description: link.description ?? link.title ?? undefined,
      successUrl: link.successUrl ?? undefined,
      cancelUrl: link.cancelUrl ?? undefined,
      callbackUrl: link.callbackUrl ?? undefined,
    });

    const origin = process.env.APP_URL?.replace(/\/$/, "") ?? new URL(req.url).origin;
    return NextResponse.redirect(`${origin}/pay/${payment.id}`, 303);
  } catch (err) {
    console.error(`[payment-link] ${id} start failed:`, (err as Error).message);
    return NextResponse.redirect(new URL(`/link/${id}?error=1`, req.url), 303);
  }
}