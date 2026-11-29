import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { isBep20Address } from "@/lib/settlement";

// GET /api/dashboard/payout -> the merchant's instant-payout settings.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  return NextResponse.json({
    payoutAddress: merchant.payoutAddress ?? "",
    autoWithdraw: merchant.autoWithdraw ?? false,
  });
}

const Body = z.object({
  payoutAddress: z.string().max(200).optional(),
  autoWithdraw: z.boolean().optional(),
});

// POST /api/dashboard/payout -> save the payout address and/or the auto-payout switch.
export async function POST(req: NextRequest) {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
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

  const data: { payoutAddress?: string | null; autoWithdraw?: boolean } = {};

  if (parsed.data.payoutAddress !== undefined) {
    const address = parsed.data.payoutAddress.trim();
    if (address === "") {
      data.payoutAddress = null;
    } else if (!isBep20Address(address)) {
      return NextResponse.json(
        { error: "Enter a valid USDT-BEP20 address (0x + 40 hex)." },
        { status: 400 },
      );
    } else {
      data.payoutAddress = address;
    }
  }

  if (parsed.data.autoWithdraw !== undefined) {
    const nextAddress =
      data.payoutAddress !== undefined ? data.payoutAddress : merchant.payoutAddress;
    if (parsed.data.autoWithdraw && !nextAddress) {
      return NextResponse.json(
        { error: "Add a payout address before turning on auto-payout." },
        { status: 400 },
      );
    }
    data.autoWithdraw = parsed.data.autoWithdraw;
    // Turning it off also clears the "on" state but keeps the address for later.
  }

  const updated = await prisma.merchant.update({
    where: { id: merchant.id },
    data,
    select: { payoutAddress: true, autoWithdraw: true },
  });

  return NextResponse.json({
    ok: true,
    payoutAddress: updated.payoutAddress ?? "",
    autoWithdraw: updated.autoWithdraw,
  });
}