import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";

import { isAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { markRefundPaid } from "@/lib/refunds";
import { attemptDelivery, enqueueWebhook } from "@/lib/webhooks";

const Body = z.object({
  id: z.string().min(1),
  action: z.enum(["paid", "rejected"]),
  txid: z.string().max(200).optional(),
  note: z.string().max(500).optional(),
});

// POST /api/admin/refunds -> mark a refund paid (operator sent the USDT) or rejected.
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
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const existing = await prisma.refund.findUnique({ where: { id: parsed.data.id } });
  if (!existing) {
    return NextResponse.json({ error: "Refund not found" }, { status: 404 });
  }

  try {
    if (parsed.data.action === "rejected") {
      const updated = await prisma.refund.update({
        where: { id: existing.id },
        data: {
          status: "rejected",
          txid: parsed.data.txid?.trim() || null,
          reason: parsed.data.note?.trim() || existing.reason,
          processedAt: new Date(),
        },
      });
      return NextResponse.json({ ok: true, refund: { id: updated.id, status: updated.status } });
    }

    const { refund, payment } = await markRefundPaid(existing, parsed.data.txid);
    try {
      const deliveryId = await enqueueWebhook(payment, "payment.refunded", {
        refund_id: refund.id,
        refund_amount: refund.amount,
        refund_address: refund.address,
        refund_status: refund.status,
        refund_txid: refund.txid,
        refunded_total: payment.refundedAmount,
      });
      if (deliveryId) {
        try {
          after(() => attemptDelivery(deliveryId).catch(() => undefined));
        } catch {
          /* not in a request scope — the cron retries it */
        }
      }
    } catch (err) {
      console.error(`[refund] webhook enqueue for ${refund.id} failed:`, (err as Error).message);
    }

    return NextResponse.json({
      ok: true,
      refund: { id: refund.id, status: refund.status },
      payment: { id: payment.id, refunded_amount: payment.refundedAmount },
    });
  } catch (err) {
    console.error("admin refund action failed:", (err as Error).message);
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}