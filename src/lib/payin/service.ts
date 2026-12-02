// Cross-chain pay-in service: resolve a catalogue asset, quote the crypto
// amount for a USD invoice, and create the provider order.
//
// No funds move here. The buyer funds the returned payin address; the status
// poller credits the merchant when the provider reports `finished`.

import { ApiError } from "@/lib/api-auth";
import { CURRENCIES } from "@/lib/currencies";
import { formatUnits, parseUnits } from "@/lib/units";
import { CROSS_CHAIN_ASSETS, type CrossChainAsset } from "@/lib/swap/catalogue";
import {
  ChangeNowPayinClient,
  crossChainPayinConfigFromEnv,
  defaultPayoutHttp,
  PayinError,
  type PayinOrder,
  type PayinQuote,
} from "./crossChainPayin";

export type PayinAsset = CrossChainAsset;

/** Convert a USD string (2 dp) into the 18-dp USDT ledger format. */
export function usdTo18(value: string): string {
  return formatUnits(parseUnits(value, 2) * 10n ** 16n, 18);
}

/**
 * Resolve a buyer-facing currency string to a cross-chain catalogue asset.
 * Returns null for a native asset (the caller keeps the direct on-chain path).
 * Throws ApiError(400) for an unknown asset.
 */
export function resolvePayinAsset(
  input: string,
  network?: string,
): PayinAsset | null {
  const raw = input.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();

  // Native first: the existing direct path is cheaper and already watched.
  const native = CURRENCIES.find((c) => {
    if (c.id.toUpperCase() === upper) return true;
    if (c.symbol.toUpperCase() !== upper) return false;
    if (!network) return true;
    const n = network.trim().toUpperCase();
    return c.networkCode.toUpperCase() === n || c.network.toUpperCase() === n;
  });
  if (native) return null;

  const [tickerRaw, ...rest] = raw.toLowerCase().split(".");
  const ticker = tickerRaw.trim();
  const wantNetwork = (network ?? rest.join(".") ?? "").trim().toLowerCase();

  let matches = CROSS_CHAIN_ASSETS.filter((a) => a.ticker === ticker);
  if (wantNetwork) matches = matches.filter((a) => a.network === wantNetwork);
  if (matches.length === 0) {
    throw new ApiError(
      400,
      "UNKNOWN_CURRENCY",
      `Unsupported currency: ${input}${network ? ` on ${network}` : ""}.`,
    );
  }
  // Prefer an exact id match (`xrp.xrp`), then the asset's own chain
  // (`xrp` -> `xrp.xrp`), then the first catalogue pair.
  const exact = matches.find((a) => a.id.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  const ownChain = matches.find((a) => a.network === ticker);
  return ownChain ?? matches[0];
}

export function payinClient(): ChangeNowPayinClient {
  const config = crossChainPayinConfigFromEnv();
  if (!config.apiKey) {
    throw new ApiError(
      503,
      "CROSS_CHAIN_UNAVAILABLE",
      "Cross-chain payments are not configured on this deployment.",
    );
  }
  return new ChangeNowPayinClient(defaultPayoutHttp(), config);
}

export function isPayinConfigured(): boolean {
  return Boolean(crossChainPayinConfigFromEnv().apiKey);
}

/** Quote the crypto amount a buyer must send to settle `baseUsd`. */
export async function quotePayin(args: {
  asset: PayinAsset;
  baseUsd: string;
  client?: ChangeNowPayinClient;
}): Promise<PayinQuote> {
  const client = args.client ?? payinClient();
  try {
    return await client.quoteForUsd({
      asset: { currency: args.asset.ticker, network: args.asset.network },
      targetUsd: args.baseUsd,
    });
  } catch (err) {
    if (err instanceof PayinError) {
      throw new ApiError(
        err.code === "PAYIN_BELOW_MINIMUM" ? 400 : 503,
        err.code,
        err.message,
      );
    }
    throw err;
  }
}

/**
 * Create the provider exchange for an invoice. The caller persists the returned
 * payin fields; nothing is sent by this call.
 */
export async function createPayinOrder(args: {
  asset: PayinAsset;
  quote: PayinQuote;
  settlementAddress: string;
  client?: ChangeNowPayinClient;
}): Promise<PayinOrder> {
  const client = args.client ?? payinClient();
  try {
    return await client.createOrder({
      asset: { currency: args.asset.ticker, network: args.asset.network },
      fromAmount: args.quote.fromAmount,
      payoutAddress: args.settlementAddress,
    });
  } catch (err) {
    if (err instanceof PayinError) {
      throw new ApiError(503, err.code, err.message);
    }
    throw err;
  }
}
