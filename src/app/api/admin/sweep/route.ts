import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { SETTLEMENT_CURRENCY_ID } from "@/lib/settlement";
import { consolidatePayment } from "@/lib/sweep/consolidate";
import { sweepDepositAddress } from "@/lib/sweep";

const Body = z.object({ paymentId: z.string().min(1).max(64) });

/**
 * POST /api/admin/sweep -> force one finished invoice's deposit out now.
 *
 * Auto-sweep only moves funds once they clear the minimum value; this lets the
 * operator pull a smaller amount by hand. USDT-BEP20 consolidates to the
 * operator payout address; other coins sweep to the merchant's destination for
 * that chain (ignoring the auto-sweep minimum).
 */
export async function POST(req: NextRequest) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "paymentId is required." }, { status: 400 });
  }

  const payment = await prisma.payment.findUnique({
    where: { id: parsed.data.paymentId },
  });
  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }
  if (payment.status !== "finished") {
    return NextResponse.json(
      { error: "Only finished payments can be swept." },
      { status: 400 },
    );
  }

  try {
    if (payment.currencyId === SETTLEMENT_CURRENCY_ID) {
      const result = await consolidatePayment(payment, { force: true });
      return NextResponse.json({ ok: result.state === "sent" || result.state === "already", result });
    }
    const sweep = await sweepDepositAddress({
      merchantId: payment.merchantId,
      paymentId: payment.id,
      currencyId: payment.currencyId,
      fromAddress: payment.address,
      derivationIndex: payment.derivationIndex,
    });
    return NextResponse.json({
      ok: sweep.status === "sent" || sweep.status === "confirmed",
      result: { state: sweep.status, txid: sweep.txid, error: sweep.error },
    });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Sweep failed." },
      { status: 500 },
    );
  }
}
