import { apiHandler } from "@/lib/api-auth";
import { PAYMENT_CURRENCY_IDS } from "@/lib/currencies";

// GET /api/v1/status -> public liveness probe (no API key).
export const GET = apiHandler(async () => {
  return {
    status: "ok",
    service: "IgnisPayments",
    api_version: "1.0",
    currencies: PAYMENT_CURRENCY_IDS.length,
    time: new Date().toISOString(),
  };
});

export const dynamic = "force-dynamic";