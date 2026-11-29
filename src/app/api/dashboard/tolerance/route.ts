import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { formatUnits, parseUnits } from "@/lib/units";

/** Merchant-ledger amounts are always USD/USDT with 18 decimals. */
const USD_DECIMALS = 18;

/** Hard ceiling so a fat-fingered tolerance cannot waive a whole invoice. */
const MAX_TOLERANCE_USD = 100;

const Body = z.object({
  toleranceUsd: z.union([z.string(), z.number()]),
});

// GET /api/dashboard/tolerance -> the merchant's current underpayment tolerance.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  return NextResponse.json({ toleranceUsd: merchant.toleranceUsd || "0" });
}

// POST /api/dashboard/tolerance -> set the underpayment tolerance (USD).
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
    return NextResponse.json({ error: "Enter a tolerance amount." }, { status: 400 });
  }

  const raw = String(parsed.data.toleranceUsd).trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    return NextResponse.json(
      { error: "Tolerance must be a positive number." },
      { status: 400 },
    );
  }

  let units: bigint;
  try {
    units = parseUnits(raw, USD_DECIMALS);
  } catch {
    return NextResponse.json({ error: "Enter a valid amount." }, { status: 400 });
  }
  if (units > parseUnits(String(MAX_TOLERANCE_USD), USD_DECIMALS)) {
    return NextResponse.json(
      { error: `Tolerance cannot exceed $${MAX_TOLERANCE_USD}.` },
      { status: 400 },
    );
  }

  const toleranceUsd = formatUnits(units, USD_DECIMALS);
  await prisma.merchant.update({
    where: { id: merchant.id },
    data: { toleranceUsd },
  });

  return NextResponse.json({ ok: true, toleranceUsd });
}
