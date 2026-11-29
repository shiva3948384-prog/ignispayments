import { NextRequest } from "next/server";
import { authenticateApiRequest, apiHandler } from "@/lib/api-auth";
import { paymentCurrencies } from "@/lib/currencies";

// GET /api/v1/currencies -> list the supported asset(s) and network(s).
export const GET = apiHandler(async (req: NextRequest) => {
  await authenticateApiRequest(req);
  return {
    currencies: paymentCurrencies().map((c) => ({
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      network: c.network,
      network_code: c.networkCode,
      type: c.kind,
      decimals: c.decimals,
      min_confirmations: c.minConfirmations,
      ...(c.contract ? { contract: c.contract } : {}),
    })),
  };
});
