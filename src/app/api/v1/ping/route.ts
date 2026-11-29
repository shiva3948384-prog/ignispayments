import { NextRequest } from "next/server";
import { authenticateApiRequest, apiHandler } from "@/lib/api-auth";
import { maskApiKey } from "@/lib/apikeys";
import { PAYMENT_CURRENCY_IDS } from "@/lib/currencies";

// GET /api/v1/ping  -> verifies your API key is correct.
export const GET = apiHandler(async (req: NextRequest) => {
  const auth = await authenticateApiRequest(req);
  return {
    ok: true,
    merchant_id: auth.merchantId,
    api_key: maskApiKey(auth.keyLast4),
    currencies: PAYMENT_CURRENCY_IDS.length,
    time: new Date().toISOString(),
  };
});
