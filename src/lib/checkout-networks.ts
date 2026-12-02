// Network-first checkout catalogue.
//
// The checkout page only needs the network list up front; the currencies for
// the selected network are fetched on demand. This keeps the Worker's initial
// payload small enough for the edge CPU/response limits while still exposing
// every native and catalogue asset.

import { paymentCurrencies } from "./currencies";
import { CROSS_CHAIN_ASSETS } from "./swap/catalogue";

export type CheckoutCoin = {
  id: string;
  symbol: string;
  name: string;
  network: string;
  logo: string;
};

export type CheckoutNetwork = {
  code: string;
  label: string;
  currencies: CheckoutCoin[];
};

export type CheckoutNetworkSummary = {
  code: string;
  label: string;
  count: number;
};

const NETWORK_LABELS: Record<string, string> = {
  btc: "Bitcoin",
  eth: "Ethereum",
  bsc: "BNB Smart Chain",
  trx: "Tron",
  sol: "Solana",
  xrp: "XRP Ledger",
  ltc: "Litecoin",
  doge: "Dogecoin",
  bch: "Bitcoin Cash",
  ton: "TON",
  pol: "Polygon",
  matic: "Polygon",
  avax: "Avalanche",
  arbitrum: "Arbitrum",
  base: "Base",
  optimism: "Optimism",
};

const NATIVE_NETWORK_KEYS: Record<string, string> = {
  Bitcoin: "btc",
  Ethereum: "eth",
  "BNB Smart Chain": "bsc",
  Tron: "trx",
  Solana: "sol",
  Litecoin: "ltc",
  Dogecoin: "doge",
  "Bitcoin Cash": "bch",
  TON: "ton",
  Polygon: "pol",
  "Avalanche C-Chain": "avax",
  "Arbitrum One": "arbitrum",
  Base: "base",
  Optimism: "optimism",
};

function nativeNetworkKey(network: string): string {
  return (
    NATIVE_NETWORK_KEYS[network] ??
    network.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  );
}

export function networkLabel(code: string): string {
  return NETWORK_LABELS[code] ?? code.toUpperCase();
}

function build(): CheckoutNetwork[] {
  const seen = new Set<string>();
  const groups = new Map<string, CheckoutNetwork>();

  const add = (key: string, coin: CheckoutCoin) => {
    const dedupe = `${coin.symbol.toUpperCase()}|${key}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    const label = networkLabel(key);
    const group =
      groups.get(key) ?? { code: key, label, currencies: [] as CheckoutCoin[] };
    group.currencies.push({ ...coin, network: label });
    groups.set(key, group);
  };

  for (const c of paymentCurrencies()) {
    add(nativeNetworkKey(c.network), {
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      network: c.network,
      logo: c.logo,
    });
  }

  for (const a of CROSS_CHAIN_ASSETS) {
    add(a.network, {
      id: a.id,
      symbol: a.ticker.toUpperCase(),
      name: a.name,
      network: a.network,
      logo: "",
    });
  }

  return [...groups.values()]
    .map((g) => ({
      ...g,
      currencies: g.currencies.sort((a, b) => a.symbol.localeCompare(b.symbol)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

let cache: CheckoutNetwork[] | null = null;

export function checkoutNetworks(): CheckoutNetwork[] {
  if (!cache) cache = build();
  return cache;
}

export function networkSummaries(): CheckoutNetworkSummary[] {
  return checkoutNetworks().map(({ code, label, currencies }) => ({
    code,
    label,
    count: currencies.length,
  }));
}

export function currenciesForNetwork(code: string): CheckoutCoin[] {
  const key = code.trim().toLowerCase();
  return checkoutNetworks().find((n) => n.code === key)?.currencies ?? [];
}
