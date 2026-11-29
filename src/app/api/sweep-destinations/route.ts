import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { listChains, validateSweepAddress } from "@/lib/chains";

// GET /api/sweep-destinations -> the merchant's per-chain destination addresses
// plus the list of chains that can be configured.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const rows = await prisma.sweepDestination.findMany({
    where: { merchantId: merchant.id },
    orderBy: { chainKey: "asc" },
  });

  return NextResponse.json({
    chains: listChains(),
    destinations: rows.map((d) => ({
      chainKey: d.chainKey,
      address: d.address,
      updatedAt: d.updatedAt,
    })),
  });
}

const UpsertBody = z.object({
  chainKey: z.string().min(1),
  address: z.string().min(1).max(200),
});

// POST /api/sweep-destinations -> create or replace a destination address.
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
  const parsed = UpsertBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "chainKey and address are required" }, { status: 400 });
  }

  const chain = listChains().find((c) => c.chainKey === parsed.data.chainKey);
  if (!chain) {
    return NextResponse.json({ error: "Unknown chain" }, { status: 400 });
  }

  const address = parsed.data.address.trim();
  const invalid = validateSweepAddress(chain.family, address);
  if (invalid) {
    return NextResponse.json({ error: invalid }, { status: 400 });
  }

  const saved = await prisma.sweepDestination.upsert({
    where: {
      merchantId_chainKey: { merchantId: merchant.id, chainKey: chain.chainKey },
    },
    create: { merchantId: merchant.id, chainKey: chain.chainKey, address },
    update: { address },
  });

  return NextResponse.json({
    ok: true,
    destination: {
      chainKey: saved.chainKey,
      address: saved.address,
      updatedAt: saved.updatedAt,
    },
  });
}

const DeleteBody = z.object({ chainKey: z.string().min(1) });

// DELETE /api/sweep-destinations -> remove a destination address.
export async function DELETE(req: NextRequest) {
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
  const parsed = DeleteBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "chainKey is required" }, { status: 400 });
  }

  const res = await prisma.sweepDestination.deleteMany({
    where: { merchantId: merchant.id, chainKey: parsed.data.chainKey },
  });
  if (res.count === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
