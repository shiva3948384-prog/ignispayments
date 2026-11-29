import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { isBep20Address } from "@/lib/settlement";

export const dynamic = "force-dynamic";

// Statuses where collecting a refund address still makes sense: the invoice may
// be paid (now or late) and money may need to go back to the buyer.
const ACCEPTS_REFUND_ADDRESS = new Set([
  "waiting",
  "confirming",
  "partially_paid",
  "overpaid",
  "underpaid",
  "expired",
  "finished",
]);

// POST /api/pay/{id}/refund-address — the buyer optionally tells us where to
// send a USDT-BEP20 refund. Crypto payments do not reveal a reusable refund
// address, so this is the only way the operator can return money without
// asking the buyer out-of-band.
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;

  let body: { address?: unknown } | null = null;
  try {
    body = (await req.json()) as { address?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const address = typeof body?.address === "string" ? body.address.trim() : "";
  if (!address || !isBep20Address(address)) {
    return NextResponse.json(
      { error: "Enter a valid USDT-BEP20 address (0x + 40 hex characters)." },
      { status: 400 },
    );
  }

  let payment;
  try {
    payment = await prisma.payment.findUnique({ where: { id } });
  } catch (err) {
    console.error("refund-address: database unavailable", err);
    return NextResponse.json(
      { error: "Service is busy. Please retry." },
      { status: 503, headers: { "Retry-After": "3", "Cache-Control": "no-store" } },
    );
  }

  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  if (!ACCEPTS_REFUND_ADDRESS.has(payment.status)) {
    return NextResponse.json(
      {
        error: `A refund address cannot be added to a ${payment.status} payment.`,
        status: payment.status,
      },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  await prisma.payment.update({
    where: { id: payment.id },
    data: { refundAddress: address },
  });

  return NextResponse.json(
    { ok: true, refund_address: address },
    { headers: { "Cache-Control": "no-store" } },
  );
}