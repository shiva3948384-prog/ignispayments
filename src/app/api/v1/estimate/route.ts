import { NextRequest } from "next/server";
import { z } from "zod";

import { authenticateApiRequest, apiHandler, ApiError } from "@/lib/api-auth";
import { normalizeAmount, resolveCurrency } from "@/lib/payments";
import { quotePayment } from "@/lib/pricing";
import { getSwapFeeBps } from "@/lib/settlement";

const Query = z.object({
  amount: z.union([z.string(), z.number()]),
  // Only USD is accepted as the source today: invoices are always priced in USD
  // and settled as USDT. Kept as a parameter for NOWPayments-style parity.
  currency_from: z.string().optional(),
  currency_to: z.string().optional(),
  network: z.string().optional(),
});

// GET /api/v1/estimate?amount=10&currency_to=USDT.BEP20
//
// Quote a USD price in a pay coin: the base amount, live gas, swap fee and the
// exact total the buyer would send. Does not create an invoice.
export const GET = apiHandler(async (req: NextRequest) => {
  await authenticateApiRequest(req);
  const sp = req.nextUrl.searchParams;

  const parsed = Query.safeParse({
    amount: sp.get("amount") ?? undefined,
    currency_from: sp.get("currency_from") ?? undefined,
    currency_to: sp.get("currency_to") ?? undefined,
    network: sp.get("network") ?? undefined,
  });
  if (!parsed.success) {
    throw new ApiError(400, "VALIDATION", "Provide an `amount` to estimate.");
  }

  const from = (parsed.data.currency_from ?? "USD").trim().toUpperCase();
  if (from !== "USD" && from !== "USDT") {
    throw new ApiError(
      400,
      "UNSUPPORTED_CURRENCY_FROM",
      "Only USD (or USDT) is supported as currency_from.",
    );
  }

  const currency = resolveCurrency(
    parsed.data.currency_to ?? "USDT.BEP20",
    parsed.data.network,
  );
  const baseUsd = normalizeAmount(parsed.data.amount, 18);

  let quote;
  try {
    quote = await quotePayment(currency, baseUsd, {}, () => getSwapFeeBps());
  } catch (err) {
    throw new ApiError(
      503,
      "PRICE_UNAVAILABLE",
      `Could not price ${currency.id} right now: ${(err as Error).message}`,
    );
  }

  return {
    currency_from: "USD",
    currency_to: quote.currencyId,
    symbol: quote.symbol,
    network: quote.network,
    price_amount: quote.baseUsd,
    pay_amount: quote.total,
    base_coin: quote.baseCoin,
    gas_fee: quote.gasFee,
    swap_fee: quote.swapFee,
    gas_fee_usd: quote.gasFeeUsd,
    swap_fee_usd: quote.swapFeeUsd,
    total_usd: quote.totalUsd,
    coin_price_usd: quote.coinPriceUsd,
    swap_fee_bps: quote.swapFeeBps,
  };
});