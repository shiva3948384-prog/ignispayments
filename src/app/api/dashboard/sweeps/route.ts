import { NextRequest, NextResponse } from "next/server";

import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { serializeSweep } from "@/lib/sweep";

// GET /api/dashboard/sweeps -> recent sweeps for the logged-in merchant.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const rows = await prisma.sweep.findMany({
    where: { merchantId: merchant.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ sweeps: rows.map(serializeSweep) });
}

// POST /api/dashboard/sweeps — disabled.
//
// Deposits consolidate automatically to the operator's payout address, so a
// merchant must not move an invoice's deposit to a wallet of their own. Use the
// withdrawal flow (Dashboard → Instant Withdrawals) instead.
export async function POST(_req: NextRequest) {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  return NextResponse.json(
    {
      error:
        "Self-sweep is disabled. Deposits consolidate automatically — withdraw from Dashboard → Instant Withdrawals.",
    },
    { status: 403 },
  );
}
