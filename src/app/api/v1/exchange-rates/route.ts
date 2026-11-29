import { NextRequest } from "next/server";

import { authenticateApiRequest, apiHandler } from "@/lib/api-auth";
import { paymentCurrencies } from "@/lib/currencies";
import { getUsdPrices } from "@/lib/pricing";

// GET /api/v1/exchange-rates -> live USD price of every supported asset.
export const GET = apiHandler(async (req: NextRequest) => {
  await authenticateApiRequest(req);

  const prices = await getUsdPrices();
  const rates: Record<string, number> = {};
  for (const c of paymentCurrencies()) {
    // Stablecoins are always 1:1 with the dollar by design.
    const isStable =
      c.symbol === "USDT" || c.symbol === "USDC" || c.symbol === "DAI";
    rates[c.id] = isStable ? 1 : prices[c.id] ?? 0;
  }

  return {
    base: "USD",
    time: new Date().toISOString(),
    rates,
  };
});

export const dynamic = "force-dynamic";