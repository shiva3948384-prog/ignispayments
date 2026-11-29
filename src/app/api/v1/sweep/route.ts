import { NextRequest } from "next/server";

import { apiHandler, ApiError } from "@/lib/api-auth";

// POST /api/v1/sweep — disabled.
//
// This gateway is custodial: every buyer deposit is USDT on BNB Smart Chain
// (BEP20) and is consolidated automatically to the operator's payout address.
// Merchants are credited in the internal ledger and withdraw from
// Dashboard → Instant Withdrawals. Merchant-triggered self-sweeps are therefore
// not available through the API.
export const POST = apiHandler(async (_req: NextRequest) => {
  throw new ApiError(
    403,
    "SWEEP_DISABLED",
    "Merchant self-sweep is disabled. Deposits consolidate automatically and you can withdraw from Dashboard → Instant Withdrawals.",
  );
});
