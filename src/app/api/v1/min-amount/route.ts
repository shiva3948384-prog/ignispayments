import { NextRequest } from "next/server";

import { authenticateApiRequest, apiHandler, ApiError } from "@/lib/api-auth";
import { paymentCurrencies } from "@/lib/currencies";
import { resolveCurrency, MIN_INVOICE_USD } from "@/lib/payments";
import { quotePayment } from "@/lib/pricing";
import { getSwapFeeBps } from "@/lib/settlement";

// GET /api/v1/min-amount?currency_to=BTC
// GET /api/v1/min-amount?currency_to=USDT.BEP20&network=BEP20
//
// The smallest invoice the gateway accepts, in USD, plus — when a coin is given
// — the exact minimum the buyer must send in that coin (price + live gas +
// swap). Without a coin this is the global USD floor, which is what makes gas +
// swap fees economically viable. Passing `currency_to` is the equivalent of
// calling `/estimate?amount=<floor>`.
export const GET = apiHandler(async (req: NextRequest) => {
  await authenticateApiRequest(req);
  const sp = req.nextUrl.searchParams;

  const wanted =
    sp.get("currency_to") ?? sp.get("currency") ?? sp.get("currency_from") ?? "";
  const network = sp.get("network") ?? undefined;

  const base = {
    currency_from: "USD",
    min_amount: MIN_INVOICE_USD,
    supported_currencies: paymentCurrencies().length,
  };

  // No coin asked for: return the global floor only (no network calls).
  if (!wanted.trim()) {
    return base;
  }

  const currency = resolveCurrency(wanted.trim(), network);
  let quote;
  try {
    quote = await quotePayment(currency, MIN_INVOICE_USD, {}, () => getSwapFeeBps());
  } catch (err) {
    throw new ApiError(
      503,
      "PRICE_UNAVAILABLE",
      `Could not price ${currency.id} right now: ${(err as Error).message}`,
    );
  }

  return {
    ...base,
    currency_to: quote.currencyId,
    symbol: quote.symbol,
    network: quote.network,
    // The smallest amount a buyer can send in THIS coin (price + gas + swap).
    min_amount_coin: quote.total,
    min_amount_usd: quote.totalUsd,
    coin_price_usd: quote.coinPriceUsd,
    gas_fee: quote.gasFee,
    swap_fee: quote.swapFee,
    swap_fee_bps: quote.swapFeeBps,
  };
});