import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";

const Body = z.object({
  id: z.string().min(1),
  action: z.enum(["paid", "rejected"]),
  txid: z.string().max(200).optional(),
  note: z.string().max(500).optional(),
});

// POST /api/admin/withdrawals -> mark a merchant payout paid or rejected.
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

  const existing = await prisma.withdrawal.findUnique({
    where: { id: parsed.data.id },
  });
  if (!existing) {
    return NextResponse.json({ error: "Withdrawal not found" }, { status: 404 });
  }

  const updated = await prisma.withdrawal.update({
    where: { id: existing.id },
    data: {
      status: parsed.data.action === "paid" ? "paid" : "rejected",
      txid: parsed.data.txid?.trim() || null,
      note: parsed.data.note?.trim() || null,
      processedAt: new Date(),
    },
  });

  return NextResponse.json({ ok: true, withdrawal: { id: updated.id, status: updated.status } });
}