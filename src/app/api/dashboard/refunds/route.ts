import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { createRefund, serializeRefund } from "@/lib/refunds";
import { ApiError } from "@/lib/api-auth";

// GET /api/dashboard/refunds -> refund history.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const refunds = await prisma.refund.findMany({
    where: { merchantId: merchant.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ refunds: refunds.map(serializeRefund) });
}

const CreateBody = z.object({
  payment_id: z.string().min(1),
  amount: z.union([z.string(), z.number()]).optional(),
  address: z.string().min(1).max(200),
  reason: z.string().max(500).optional(),
});

// POST /api/dashboard/refunds -> request a refund of a paid invoice.
export async function POST(req: NextRequest) {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  if (!merchant.emailVerified) {
    return NextResponse.json(
      { error: "Confirm your email before requesting a refund." },
      { status: 403 },
    );
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = CreateBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Payment, amount and address are required." },
      { status: 400 },
    );
  }

  try {
    const refund = await createRefund({
      merchantId: merchant.id,
      paymentId: parsed.data.payment_id,
      amount: parsed.data.amount,
      address: parsed.data.address,
      reason: parsed.data.reason,
    });
    return NextResponse.json({ ok: true, refund: serializeRefund(refund) });
  } catch (err) {
    if (err instanceof ApiError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("refund request failed:", (err as Error).message);
    return NextResponse.json({ error: "Could not create the refund." }, { status: 500 });
  }
}