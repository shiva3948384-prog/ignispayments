import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isAdmin } from "@/lib/admin-auth";
import {
  COMMISSION_BPS,
  DEFAULT_SWAP_FEE_BPS,
  SETTING_ADMIN_PAYOUT,
  SETTING_SWAP_FEE_BPS,
  getAdminPayoutAddress,
  getSwapFeeBps,
  isBep20Address,
  setSetting,
} from "@/lib/settlement";

// The admin console is disabled (404) unless ADMIN_PASSWORD is set and the
// caller holds a valid admin cookie.
export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({
    payoutAddress: await getAdminPayoutAddress(),
    swapFeeBps: await getSwapFeeBps(),
    defaultSwapFeeBps: DEFAULT_SWAP_FEE_BPS,
    commissionBps: Number(COMMISSION_BPS),
  });
}

const Body = z.object({
  payoutAddress: z.string().max(200).optional(),
  swapFeeBps: z.union([z.string(), z.number()]).optional(),
});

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

  try {
    if (parsed.data.payoutAddress !== undefined) {
      const address = parsed.data.payoutAddress.trim();
      // An empty value means "leave it unchanged" so a fee-only save never
      // fails because no payout address has been configured yet.
      if (address !== "") {
        if (!isBep20Address(address)) {
          return NextResponse.json(
            { error: "Enter a valid USDT BEP20 address (0x + 40 hex)." },
            { status: 400 },
          );
        }
        await setSetting(SETTING_ADMIN_PAYOUT, address);
      }
    }

    if (parsed.data.swapFeeBps !== undefined) {
      const bps = Number(parsed.data.swapFeeBps);
      if (!Number.isFinite(bps) || bps < 0 || bps > 2000) {
        return NextResponse.json(
          { error: "Swap fee must be between 0% and 20%." },
          { status: 400 },
        );
      }
      await setSetting(SETTING_SWAP_FEE_BPS, String(Math.round(bps)));
    }
  } catch (err) {
    console.error("admin settings save failed:", (err as Error).message);
    return NextResponse.json(
      { error: "Could not save settings. Please retry." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    payoutAddress: await getAdminPayoutAddress(),
    swapFeeBps: await getSwapFeeBps(),
    commissionBps: Number(COMMISSION_BPS),
  });
}