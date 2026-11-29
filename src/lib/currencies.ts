// Single source of truth for every coin / network the gateway supports.
// Used by the public API (/v1/currencies), the checkout UI and the wallet engine.
//
// Logos live in /public/coins as self-hosted SVGs — no external CDN calls.

export type ChainFamily =
  | "bitcoin"
  | "evm"
  | "tron"
  | "solana"
  | "dogecoin"
  | "litecoin"
  | "ton";

export type Currency = {
  /** Public id used in the API, e.g. "USDT.TRC20" */
  id: string;
  symbol: string;
  name: string;
  network: string;
  networkCode: string;
  /** Which wallet engine derives addresses for it */
  family: ChainFamily;
  kind: "coin" | "token";
  decimals: number;
  minConfirmations: number;
  /** Native coin address for tokens (informational) or null */
  contract?: string;
  color: string;
  /** Path to the self-hosted logo SVG */
  logo: string;
};

export const CURRENCIES: Currency[] = [
  {
    id: "BTC",
    symbol: "BTC",
    name: "Bitcoin",
    network: "Bitcoin",
    networkCode: "MAINNET",
    family: "bitcoin",
    kind: "coin",
    decimals: 8,
    minConfirmations: 2,
    color: "#f7931a",
    logo: "/coins/btc.svg",
  },
  {
    id: "ETH",
    symbol: "ETH",
    name: "Ethereum",
    network: "Ethereum",
    networkCode: "ERC20",
    family: "evm",
    kind: "coin",
    decimals: 18,
    minConfirmations: 12,
    color: "#627eea",
    logo: "/coins/eth.svg",
  },
  {
    id: "USDT.TRC20",
    symbol: "USDT",
    name: "Tether USD",
    network: "Tron",
    networkCode: "TRC20",
    family: "tron",
    kind: "token",
    decimals: 6,
    minConfirmations: 19,
    contract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    color: "#26a17b",
    logo: "/coins/usdt.svg",
  },
  {
    id: "USDT.ERC20",
    symbol: "USDT",
    name: "Tether USD",
    network: "Ethereum",
    networkCode: "ERC20",
    family: "evm",
    kind: "token",
    decimals: 6,
    minConfirmations: 12,
    contract: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
    color: "#26a17b",
    logo: "/coins/usdt.svg",
  },
  {
    id: "USDT.BEP20",
    symbol: "USDT",
    name: "Tether USD",
    network: "BNB Smart Chain",
    networkCode: "BEP20",
    family: "evm",
    kind: "token",
    decimals: 18,
    minConfirmations: 15,
    contract: "0x55d398326f99059fF775485246999027B3197955",
    color: "#26a17b",
    logo: "/coins/usdt.svg",
  },
  {
    id: "USDC.ERC20",
    symbol: "USDC",
    name: "USD Coin",
    network: "Ethereum",
    networkCode: "ERC20",
    family: "evm",
    kind: "token",
    decimals: 6,
    minConfirmations: 12,
    contract: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    color: "#2775ca",
    logo: "/coins/usdc.svg",
  },
  {
    id: "USDC.SOL",
    symbol: "USDC",
    name: "USD Coin",
    network: "Solana",
    networkCode: "SPL",
    family: "solana",
    kind: "token",
    decimals: 6,
    minConfirmations: 1,
    contract: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    color: "#2775ca",
    logo: "/coins/usdc.svg",
  },
  {
    id: "BNB",
    symbol: "BNB",
    name: "BNB",
    network: "BNB Smart Chain",
    networkCode: "BEP20",
    family: "evm",
    kind: "coin",
    decimals: 18,
    minConfirmations: 15,
    color: "#f3ba2f",
    logo: "/coins/bnb.svg",
  },
  {
    id: "POL",
    symbol: "POL",
    name: "Polygon",
    network: "Polygon",
    networkCode: "POLYGON",
    family: "evm",
    kind: "coin",
    decimals: 18,
    minConfirmations: 30,
    color: "#8247e5",
    logo: "/coins/pol.svg",
  },
  {
    id: "AVAX",
    symbol: "AVAX",
    name: "Avalanche",
    network: "Avalanche C-Chain",
    networkCode: "AVAXC",
    family: "evm",
    kind: "coin",
    decimals: 18,
    minConfirmations: 12,
    color: "#e84142",
    logo: "/coins/avax.svg",
  },
  {
    id: "TRX",
    symbol: "TRX",
    name: "Tron",
    network: "Tron",
    networkCode: "TRC20",
    family: "tron",
    kind: "coin",
    decimals: 6,
    minConfirmations: 19,
    color: "#eb0029",
    logo: "/coins/trx.svg",
  },
  {
    id: "LTC",
    symbol: "LTC",
    name: "Litecoin",
    network: "Litecoin",
    networkCode: "MAINNET",
    family: "litecoin",
    kind: "coin",
    decimals: 8,
    minConfirmations: 3,
    color: "#345d9d",
    logo: "/coins/ltc.svg",
  },
  {
    id: "DOGE",
    symbol: "DOGE",
    name: "Dogecoin",
    network: "Dogecoin",
    networkCode: "MAINNET",
    family: "dogecoin",
    kind: "coin",
    decimals: 8,
    minConfirmations: 6,
    color: "#c2a633",
    logo: "/coins/doge.svg",
  },
  {
    id: "BCH",
    symbol: "BCH",
    name: "Bitcoin Cash",
    network: "Bitcoin Cash",
    networkCode: "MAINNET",
    family: "bitcoin",
    kind: "coin",
    decimals: 8,
    minConfirmations: 2,
    color: "#8dc351",
    logo: "/coins/bch.svg",
  },
  {
    id: "SOL",
    symbol: "SOL",
    name: "Solana",
    network: "Solana",
    networkCode: "MAINNET",
    family: "solana",
    kind: "coin",
    decimals: 9,
    minConfirmations: 1,
    color: "#14f195",
    logo: "/coins/sol.svg",
  },
  {
    id: "TON",
    symbol: "TON",
    name: "Toncoin",
    network: "TON",
    networkCode: "MAINNET",
    family: "ton",
    kind: "coin",
    decimals: 9,
    minConfirmations: 1,
    color: "#0098ea",
    logo: "/coins/ton.svg",
  },
  {
    id: "DAI.ERC20",
    symbol: "DAI",
    name: "Dai",
    network: "Ethereum",
    networkCode: "ERC20",
    family: "evm",
    kind: "token",
    decimals: 18,
    minConfirmations: 12,
    contract: "0x6B175474E89094C44Da98b954EedeAC495271d0F",
    color: "#f5ac37",
    logo: "/coins/dai.svg",
  },
  {
    id: "LINK.ERC20",
    symbol: "LINK",
    name: "Chainlink",
    network: "Ethereum",
    networkCode: "ERC20",
    family: "evm",
    kind: "token",
    decimals: 18,
    minConfirmations: 12,
    contract: "0x514910771AF9Ca656af840dff83E8264EcF986CA",
    color: "#2a5ada",
    logo: "/coins/link.svg",
  },
];

export function findCurrency(id: string): Currency | undefined {
  const needle = id.trim().toUpperCase();
  return CURRENCIES.find((c) => c.id.toUpperCase() === needle);
}

// The buyer may pay with any supported coin. Every invoice is priced in USD and
// settled to the merchant as USDT-BEP20, so all coins are invoiceable.
export const PAYMENT_CURRENCY_IDS: string[] = CURRENCIES.map((c) => c.id);

export function paymentCurrencies(): Currency[] {
  return CURRENCIES.slice();
}
