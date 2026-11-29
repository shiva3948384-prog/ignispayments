// Live pricing + fee quote engine.
//
// The merchant always prices an invoice in USD (settled as USDT).
// The buyer may pay in any supported coin, so before a checkout is shown we
// convert that USD price into the chosen coin and add:
//
//   * a flat gas fee   — $0.01 per invoice, identical for every coin;
//   * a swap fee       — a configurable % (default 0.5%) that covers converting
//     the coin back to USDT-BEP20 (the operator converts manually; see the
//     admin console). The settlement coin (USDT-BEP20) carries no swap fee.
//
// Both fees are charged to the buyer, in the same coin they pay with. The
// merchant is credited the original USD amount, so the gas + swap fees stay
// with the operator as the conversion buffer.
//
// No third-party API key is required: prices come from CoinGecko (primary),
// then Binance.US and Coinbase Exchange (fallbacks). binance.com and CoinGecko
// rate-limit/block Cloudflare's shared egress IPs (403/429), so the fallbacks
// are not optional — they are what keep non-stablecoin invoicing alive.

import { evmRpcUrl } from "./chains";
import { CURRENCIES, findCurrency, type Currency } from "./currencies";
import { formatUnits, parseUnits } from "./units";

/** Settlement decimals for the USD ledger (USDT-BEP20 uses 18). */
const USD_DECIMALS = 18;

/** Stablecoins are pegged 1:1 to USD; no need to hit the network for them. */
const STABLECOINS = new Set([
  "USDT.TRC20",
  "USDT.ERC20",
  "USDT.BEP20",
  "USDC.ERC20",
  "USDC.SOL",
  "DAI.ERC20",
]);

/** CoinGecko id per currency (used for the primary price feed). */
const COINGECKO_ID: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  "USDT.TRC20": "tether",
  "USDT.ERC20": "tether",
  "USDT.BEP20": "tether",
  "USDC.ERC20": "usd-coin",
  "USDC.SOL": "usd-coin",
  BNB: "binancecoin",
  POL: "polygon-ecosystem-token",
  AVAX: "avalanche-2",
  TRX: "tron",
  LTC: "litecoin",
  DOGE: "dogecoin",
  BCH: "bitcoin-cash",
  SOL: "solana",
  TON: "the-open-network",
  "DAI.ERC20": "dai",
  "LINK.ERC20": "chainlink",
};

/** Binance symbol per currency (fallback when CoinGecko is rate-limited). */
const BINANCE_SYMBOL: Record<string, string> = {
  BTC: "BTCUSDT",
  ETH: "ETHUSDT",
  BNB: "BNBUSDT",
  POL: "POLUSDT",
  AVAX: "AVAXUSDT",
  TRX: "TRXUSDT",
  LTC: "LTCUSDT",
  DOGE: "DOGEUSDT",
  BCH: "BCHUSDT",
  SOL: "SOLUSDT",
  TON: "TONUSDT",
  "DAI.ERC20": "DAIUSDT",
  "LINK.ERC20": "LINKUSDT",
  "USDC.ERC20": "USDCUSDT",
  "USDC.SOL": "USDCUSDT",
};

/** Native coin per EVM network code (gas is paid in the chain's native coin). */
const EVM_NATIVE_ID: Record<string, string> = {
  ERC20: "ETH",
  BEP20: "BNB",
  POLYGON: "POL",
  AVAXC: "AVAX",
};

/** Conservative fallback gas cost (USD) when a live estimate is unavailable. */
const FALLBACK_GAS_USD = 0.5;

/**
 * Flat network/gas fee charged to the buyer, in USD, for every currency.
 *
 * The operator sets this once and it applies to all coins regardless of the
 * live on-chain gas price, so the checkout total is predictable. The demo
 * checkout overrides it to 0 so its total equals the list price.
 */
export const FIXED_GAS_USD = 0.01;

/**
 * Last successful live gas estimate per EVM network (USD). A transient RPC or
 * price-feed failure should reuse a recent real estimate instead of jumping to
 * the conservative $0.50 fallback, which would overcharge the buyer.
 */
const GAS_CACHE_TTL_MS = 10 * 60_000;
const gasUsdCache = new Map<string, { at: number; usd: number }>();

function cachedGasUsd(networkCode: string): number | null {
  const c = gasUsdCache.get(networkCode);
  return c && Date.now() - c.at < GAS_CACHE_TTL_MS ? c.usd : null;
}

const PRICE_TTL_MS = 60_000;

// How long a coin's last successfully-fetched price may be reused if every
// feed fails on a later refresh. Keeps a transient outage from blocking sales
// without pricing on genuinely stale data for long.
const LAST_GOOD_TTL_MS = 5 * 60_000;

const BINANCE_US_BASE = "https://api.binance.us";
const COINBASE_EXCHANGE_BASE = "https://api.exchange.coinbase.com";

const lastGoodPrices = new Map<string, { price: number; at: number }>();

let priceCache: { at: number; prices: Record<string, number> } | null = null;

async function fetchJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Minimal JSON-RPC call (POST) for reading a chain's current gas price. */
async function rpcCall<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message ?? "RPC error");
    return json.result as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * USD price for every supported currency, keyed by currency id.
 * Cached for a minute so a busy checkout page doesn't hammer the feed.
 */
export async function getUsdPrices(): Promise<Record<string, number>> {
  const now = Date.now();
  if (priceCache && now - priceCache.at < PRICE_TTL_MS) return priceCache.prices;

  const prices: Record<string, number> = {};
  for (const c of CURRENCIES) if (STABLECOINS.has(c.id)) prices[c.id] = 1;

  // 1) CoinGecko — one request for every non-stable coin.
  try {
    const ids = [
      ...new Set(
        CURRENCIES.filter((c) => !STABLECOINS.has(c.id))
          .map((c) => COINGECKO_ID[c.id])
          .filter(Boolean),
      ),
    ];
    if (ids.length > 0) {
      const data = await fetchJson<Record<string, { usd?: number }>>(
        `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(
          ",",
        )}&vs_currencies=usd`,
      );
      for (const c of CURRENCIES) {
        const id = COINGECKO_ID[c.id];
        const p = id ? data[id]?.usd : undefined;
        if (typeof p === "number" && p > 0) prices[c.id] = p;
      }
    }
  } catch {
    /* fall through to Binance */
  }

  // 2) Binance.US — per-symbol fallback. binance.com returns 403 to Workers
  //    (and CoinGecko 429s under Cloudflare's shared IPs), but binance.us is
  //    reachable and lists every non-stablecoin here except TON. Requests run
  //    in parallel so a refresh costs one round-trip, not twelve.
  const afterGecko = CURRENCIES.filter((c) => !prices[c.id] && BINANCE_SYMBOL[c.id]);
  await Promise.allSettled(
    afterGecko.map(async (c) => {
      try {
        const row = await fetchJson<{ price?: string }>(
          `${BINANCE_US_BASE}/api/v3/ticker/price?symbol=${BINANCE_SYMBOL[c.id]}`,
          6000,
        );
        const p = Number(row.price);
        if (typeof p === "number" && p > 0) prices[c.id] = p;
      } catch {
        /* fall through to Coinbase */
      }
    }),
  );

  // 3) Coinbase Exchange — fills what Binance.US lacks (e.g. TON). Product ids
  //    are canonical `<SYMBOL>-USD`.
  const afterBinance = CURRENCIES.filter((c) => !prices[c.id]);
  await Promise.allSettled(
    afterBinance.map(async (c) => {
      try {
        const row = await fetchJson<{ price?: string }>(
          `${COINBASE_EXCHANGE_BASE}/products/${c.symbol}-USD/ticker`,
          6000,
        );
        const p = Number(row.price);
        if (typeof p === "number" && p > 0) prices[c.id] = p;
      } catch {
        /* fall through to last-good */
      }
    }),
  );

  // 4) Last-good fallback: if a coin could not be priced by any live feed,
  //    reuse its most recent real price for a few minutes rather than refusing
  //    to invoice. Successful prices refresh the cache.
  for (const c of CURRENCIES) {
    const fresh = prices[c.id];
    if (typeof fresh === "number" && fresh > 0) {
      lastGoodPrices.set(c.id, { price: fresh, at: now });
      continue;
    }
    const lg = lastGoodPrices.get(c.id);
    if (lg && now - lg.at < LAST_GOOD_TTL_MS) prices[c.id] = lg.price;
  }

  priceCache = { at: now, prices };
  return prices;
}

function nativeUsd(networkCode: string, prices: Record<string, number>): number | null {
  const id = EVM_NATIVE_ID[networkCode];
  if (!id) return null;
  const p = prices[id];
  return typeof p === "number" && p > 0 ? p : null;
}

async function evmGasUsd(
  currency: Currency,
  prices: Record<string, number>,
): Promise<number> {
  const url = evmRpcUrl(currency.networkCode);
  const native = nativeUsd(currency.networkCode, prices);
  if (!url || !native) {
    return cachedGasUsd(currency.networkCode) ?? FALLBACK_GAS_USD;
  }
  const gasLimit = currency.kind === "token" ? 65_000 : 21_000;
  try {
    const result = await rpcCall<string>(url, "eth_gasPrice", []);
    const gasPrice = result ? Number(BigInt(result)) : 0;
    if (!(gasPrice > 0)) return cachedGasUsd(currency.networkCode) ?? FALLBACK_GAS_USD;
    const usd = (gasPrice * gasLimit * native) / 1e18;
    if (!(usd > 0)) return cachedGasUsd(currency.networkCode) ?? FALLBACK_GAS_USD;
    gasUsdCache.set(currency.networkCode, { at: Date.now(), usd });
    return usd;
  } catch {
    return cachedGasUsd(currency.networkCode) ?? FALLBACK_GAS_USD;
  }
}

async function bitcoinGasUsd(
  currency: Currency,
  prices: Record<string, number>,
): Promise<number> {
  const coin = prices[currency.id];
  if (!(coin > 0)) return FALLBACK_GAS_USD;
  // Typical P2WPKH sweep is ~140 vB; use 250 for headroom.
  const vsize = 250;
  let satPerVb = 5; // sane default
  try {
    const fees = await fetchJson<{ halfHourFee?: number; fastestFee?: number }>(
      "https://mempool.space/api/v1/fees/recommended",
      6000,
    );
    const live = fees.halfHourFee ?? fees.fastestFee;
    if (typeof live === "number" && live > 0) satPerVb = live;
  } catch {
    /* default rate */
  }
  return (satPerVb * vsize * coin) / 1e8;
}

/**
 * Live gas cost (USD) to move one deposit of `currency`.
 *
 * EVM + Bitcoin use a live chain reading; the rest use a conservative fixed
 * cost in the chain's native coin, priced live, which keeps them accurate in
 * USD while staying cheap to compute.
 */
export async function estimateGasUsd(
  currency: Currency,
  prices: Record<string, number>,
): Promise<number> {
  switch (currency.family) {
    case "evm":
      return evmGasUsd(currency, prices);
    case "bitcoin":
      return currency.id === "BCH"
        ? (250 * 1 * (prices.BCH || 0)) / 1e8 || FALLBACK_GAS_USD
        : bitcoinGasUsd(currency, prices);
    case "litecoin": {
      const coin = prices.LTC ?? 0;
      return coin > 0 ? (10 * 250 * coin) / 1e8 : FALLBACK_GAS_USD;
    }
    case "dogecoin": {
      const coin = prices.DOGE ?? 0;
      // 1 DOGE per kB ≈ 0.001 DOGE/byte, 250-byte sweep.
      return coin > 0 ? 0.25 * coin : FALLBACK_GAS_USD;
    }
    case "tron": {
      const coin = prices.TRX ?? 0;
      if (!(coin > 0)) return FALLBACK_GAS_USD;
      // A TRC-20 transfer burns energy; native TRX transfers are far cheaper.
      return (currency.kind === "token" ? 15 : 1) * coin;
    }
    case "solana": {
      const coin = prices.SOL ?? 0;
      if (!(coin > 0)) return FALLBACK_GAS_USD;
      // Token accounts need a little rent; native transfers are ~5000 lamports.
      const sol = currency.kind === "token" ? 0.002 : 0.00001;
      return sol * coin;
    }
    case "ton": {
      const coin = prices.TON ?? 0;
      return coin > 0 ? 0.01 * coin : FALLBACK_GAS_USD;
    }
    default:
      return FALLBACK_GAS_USD;
  }
}

/** Round a USD value up to a whole number of the coin's base units. */
function usdToCoinUnits(usd: number, coinUsd: number, decimals: number): bigint {
  if (!(coinUsd > 0)) throw new Error("coin price unavailable");
  const raw = (usd / coinUsd) * 10 ** decimals;
  // `raw` is a float: e.g. 2/50000*1e8 = 4000.0000000000005. Subtracting a tiny
  // epsilon before ceil keeps exact values exact while still rounding genuine
  // fractions up (so the merchant is never short-changed).
  const units = Math.ceil(raw - 1e-6);
  return BigInt(Math.max(0, units));
}

export type Quote = {
  currencyId: string;
  symbol: string;
  network: string;
  decimals: number;
  /** The merchant's list price, in USD (USDT, 18 dp). */
  baseUsd: string;
  /** Live price of one unit of the coin, in USD. */
  coinPriceUsd: number;
  /** Coin amount for the list price alone. */
  baseCoin: string;
  /** Gas fee, in the coin the buyer pays with. */
  gasFee: string;
  /** Swap fee, in the coin the buyer pays with. */
  swapFee: string;
  /** Total the buyer must send = baseCoin + gasFee + swapFee. */
  total: string;
  /** USD value of each part (for display). */
  gasFeeUsd: string;
  swapFeeUsd: string;
  totalUsd: string;
  swapFeeBps: number;
};

export type QuoteOptions = {
  /** Override the live price feed (tests / callers that already have prices). */
  prices?: Record<string, number>;
  /** Override the configured swap fee, in basis points. */
  swapFeeBps?: number;
  /** Override the fixed gas fee (USD) — the demo sets 0 to waive it. */
  gasUsd?: number;
};

/** Trim a decimal string to a max number of fractional digits. */
function roundUsd(n: number, dp = 6): string {
  if (!Number.isFinite(n)) return "0";
  return n.toFixed(dp).replace(/\.?0+$/, "") || "0";
}

/**
 * Build a full quote for paying a USD price in `currency`.
 *
 * `baseUsd` is a plain decimal string (e.g. "49.99"). Throws if the coin has no
 * usable price, so the caller can fall back to a coin that does.
 */
export async function quotePayment(
  currency: Currency,
  baseUsd: string,
  options: QuoteOptions = {},
  getSwapBps: () => Promise<number> | number = () => 0,
): Promise<Quote> {
  const prices = options.prices ?? (await getUsdPrices());
  const coinPriceUsd = STABLECOINS.has(currency.id) ? 1 : prices[currency.id];
  if (!(coinPriceUsd > 0)) {
    throw new Error(`No USD price available for ${currency.id}`);
  }

  const baseUnits = parseUnits(baseUsd, USD_DECIMALS);
  if (baseUnits <= 0n) throw new Error("Amount must be greater than zero");
  const base = Number(formatUnits(baseUnits, USD_DECIMALS));

  const swapFeeBps =
    options.swapFeeBps ?? (await getSwapBps());
  // Flat $0.01 gas for every currency, unless the caller overrides it (the demo
  // sets 0 so its total equals the list price).
  const gasUsd = options.gasUsd ?? FIXED_GAS_USD;
  // The settlement coin (USDT-BEP20) needs no swap back to USDT, so it only
  // carries gas. Every other coin is converted manually, so it carries the fee.
  const swapUsd =
    currency.id === "USDT.BEP20" ? 0 : (base * swapFeeBps) / 10_000;

  const baseCoinUnits = usdToCoinUnits(base, coinPriceUsd, currency.decimals);
  const gasUnits = usdToCoinUnits(gasUsd, coinPriceUsd, currency.decimals);
  const swapUnits = usdToCoinUnits(swapUsd, coinPriceUsd, currency.decimals);
  const totalUnits = baseCoinUnits + gasUnits + swapUnits;

  const f = (v: bigint) => formatUnits(v, currency.decimals);
  const totalUsd = base + gasUsd + swapUsd;

  return {
    currencyId: currency.id,
    symbol: currency.symbol,
    network: currency.networkCode,
    decimals: currency.decimals,
    baseUsd: formatUnits(baseUnits, USD_DECIMALS),
    coinPriceUsd,
    baseCoin: f(baseCoinUnits),
    gasFee: f(gasUnits),
    swapFee: f(swapUnits),
    total: f(totalUnits),
    gasFeeUsd: roundUsd(gasUsd),
    swapFeeUsd: roundUsd(swapUsd),
    totalUsd: roundUsd(totalUsd),
    swapFeeBps,
  };
}

/** Convenience: quote by currency id. */
export async function quotePaymentById(
  currencyId: string,
  baseUsd: string,
  options: QuoteOptions = {},
  getSwapBps?: () => Promise<number> | number,
): Promise<Quote> {
  const currency = findCurrency(currencyId);
  if (!currency) throw new Error(`Unknown currency: ${currencyId}`);
  return quotePayment(currency, baseUsd, options, getSwapBps);
}

/** Test-only: clear the price cache. */
export function _resetPriceCache(): void {
  priceCache = null;
}