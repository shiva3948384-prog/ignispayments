// =============================================================================
// AUDIT-ONLY — currency capability fixtures. NOT wired into the live app.
// =============================================================================
//
// Purpose: prove the difference between a *symbol* and a *(currency, network)*
// pair, and keep seven capabilities separate instead of claiming "350+ coins"
// from a mock. Every row carries its provenance:
//
//   LIVE_DECLARED      — present in src/lib/currencies.ts today.
//   PROVIDER_FIXTURE   — a synthetic shape modelled on a provider catalogue
//                        (ChangeNOW/1inch). NOT a live claim.
//   SYNTHETIC_FIXTURE  — purely invented, for boundary/format testing.
//
// Only USDT.BEP20 is marked settlement/withdrawal/payout capable in this repo
// today. A fixture having `exchange`/`swap` true does NOT mean checkout,
// deposit, settlement or payout works on the live gateway.

import { CURRENCIES, type ChainFamily } from "../currencies";

export type Capability =
  | "checkout"
  | "deposit"
  | "exchange"
  | "swap"
  | "settlement"
  | "withdrawal"
  | "payout";

export const CAPABILITIES: Capability[] = [
  "checkout",
  "deposit",
  "exchange",
  "swap",
  "settlement",
  "withdrawal",
  "payout",
];

export type Provenance = "LIVE_DECLARED" | "PROVIDER_FIXTURE" | "SYNTHETIC_FIXTURE";

export type CapabilityMatrix = Record<Capability, boolean>;

export interface CurrencyFixture {
  id: string;
  symbol: string;
  name: string;
  network: string;
  networkCode: string;
  family: ChainFamily | string;
  kind: "coin" | "token";
  decimals: number;
  provenance: Provenance;
  source: string;
  liveVerified: boolean;
  capabilities: CapabilityMatrix;
}

function caps(over: Partial<CapabilityMatrix> = {}): CapabilityMatrix {
  return {
    checkout: false,
    deposit: false,
    exchange: false,
    swap: false,
    settlement: false,
    withdrawal: false,
    payout: false,
    ...over,
  };
}

/** The 18 currency/network pairs declared in the live app. */
export function liveDeclaredFixtures(): CurrencyFixture[] {
  return CURRENCIES.map((c) => {
    const isSettlement = c.id === "USDT.BEP20";
    return {
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      network: c.network,
      networkCode: c.networkCode,
      family: c.family,
      kind: c.kind,
      decimals: c.decimals,
      provenance: "LIVE_DECLARED" as const,
      source: "src/lib/currencies.ts",
      liveVerified: true,
      // The live watcher can read deposits on every declared chain, and the
      // checkout can price every declared coin. Only USDT-BEP20 is connected
      // for settlement (auto-sweep), withdrawal and payout today.
      capabilities: caps({
        checkout: true,
        deposit: true,
        exchange: isSettlement,
        swap: isSettlement,
        settlement: isSettlement,
        withdrawal: isSettlement,
        payout: isSettlement,
      }),
    };
  });
}

interface Seed {
  symbol: string;
  name: string;
  family: string;
  kind: "coin" | "token";
  decimals: number;
}

const TOKEN_SEEDS: Seed[] = [
  { symbol: "USDT", name: "Tether USD", family: "evm", kind: "token", decimals: 6 },
  { symbol: "USDC", name: "USD Coin", family: "evm", kind: "token", decimals: 6 },
  { symbol: "DAI", name: "Dai", family: "evm", kind: "token", decimals: 18 },
  { symbol: "LINK", name: "Chainlink", family: "evm", kind: "token", decimals: 18 },
  { symbol: "UNI", name: "Uniswap", family: "evm", kind: "token", decimals: 18 },
  { symbol: "AAVE", name: "Aave", family: "evm", kind: "token", decimals: 18 },
  { symbol: "MKR", name: "Maker", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CRV", name: "Curve DAO", family: "evm", kind: "token", decimals: 18 },
  { symbol: "LDO", name: "Lido DAO", family: "evm", kind: "token", decimals: 18 },
  { symbol: "PEPE", name: "Pepe", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SHIB", name: "Shiba Inu", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ARB", name: "Arbitrum", family: "evm", kind: "token", decimals: 18 },
  { symbol: "OP", name: "Optimism", family: "evm", kind: "token", decimals: 18 },
  { symbol: "GRT", name: "The Graph", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SNX", name: "Synthetix", family: "evm", kind: "token", decimals: 18 },
  { symbol: "COMP", name: "Compound", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ENS", name: "Ethereum Name Service", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WLD", name: "Worldcoin", family: "evm", kind: "token", decimals: 18 },
  { symbol: "IMX", name: "Immutable", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BLUR", name: "Blur", family: "evm", kind: "token", decimals: 18 },
  { symbol: "JUP", name: "Jupiter", family: "solana", kind: "token", decimals: 6 },
  { symbol: "PYTH", name: "Pyth Network", family: "solana", kind: "token", decimals: 6 },
  { symbol: "BONK", name: "Bonk", family: "solana", kind: "token", decimals: 5 },
  { symbol: "WIF", name: "dogwifhat", family: "solana", kind: "token", decimals: 6 },
  { symbol: "RNDR", name: "Render", family: "solana", kind: "token", decimals: 8 },
  { symbol: "USDC", name: "USD Coin (SPL)", family: "solana", kind: "token", decimals: 6 },
  { symbol: "USDT", name: "Tether USD (TRC20)", family: "tron", kind: "token", decimals: 6 },
  { symbol: "USDD", name: "Decentralized USD", family: "tron", kind: "token", decimals: 18 },
  { symbol: "JST", name: "JUST", family: "tron", kind: "token", decimals: 18 },
  { symbol: "1INCH", name: "1inch", family: "evm", kind: "token", decimals: 18 },
  { symbol: "APE", name: "ApeCoin", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CHZ", name: "Chiliz", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SAND", name: "The Sandbox", family: "evm", kind: "token", decimals: 18 },
  { symbol: "MANA", name: "Decentraland", family: "evm", kind: "token", decimals: 18 },
  { symbol: "AXS", name: "Axie Infinity", family: "evm", kind: "token", decimals: 18 },
  { symbol: "GALA", name: "Gala", family: "evm", kind: "token", decimals: 18 },
  { symbol: "FET", name: "Artificial Superintelligence", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CAKE", name: "PancakeSwap", family: "evm", kind: "token", decimals: 18 },
  { symbol: "XVS", name: "Venus", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BAL", name: "Balancer", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SUSHI", name: "SushiSwap", family: "evm", kind: "token", decimals: 18 },
  { symbol: "YFI", name: "yearn.finance", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ZRX", name: "0x", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BAT", name: "Basic Attention", family: "evm", kind: "token", decimals: 18 },
  { symbol: "KNC", name: "Kyber Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "LRC", name: "Loopring", family: "evm", kind: "token", decimals: 18 },
  { symbol: "DYDX", name: "dYdX", family: "evm", kind: "token", decimals: 18 },
  { symbol: "GMX", name: "GMX", family: "evm", kind: "token", decimals: 18 },
  { symbol: "PENDLE", name: "Pendle", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ENA", name: "Ethena", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ETHFI", name: "ether.fi", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ONDO", name: "Ondo", family: "evm", kind: "token", decimals: 18 },
];

const NETWORKS: Array<{ code: string; name: string; family: string }> = [
  { code: "ERC20", name: "Ethereum", family: "evm" },
  { code: "BEP20", name: "BNB Smart Chain", family: "evm" },
  { code: "POLYGON", name: "Polygon", family: "evm" },
  { code: "AVAXC", name: "Avalanche C-Chain", family: "evm" },
  { code: "ARBITRUM", name: "Arbitrum One", family: "evm" },
  { code: "OPTIMISM", name: "Optimism", family: "evm" },
  { code: "BASE", name: "Base", family: "evm" },
  { code: "LINEA", name: "Linea", family: "evm" },
  { code: "SCROLL", name: "Scroll", family: "evm" },
  { code: "ZKSYNC", name: "zkSync Era", family: "evm" },
  { code: "GNOSIS", name: "Gnosis", family: "evm" },
  { code: "FANTOM", name: "Fantom", family: "evm" },
  { code: "CRONOS", name: "Cronos", family: "evm" },
  { code: "TRC20", name: "Tron", family: "tron" },
  { code: "SPL", name: "Solana", family: "solana" },
];

/** Total fixture rows we want (live-declared + generated). */
export const TARGET_FIXTURE_COUNT = 360;

const NATIVE_SEEDS: Seed[] = [
  { symbol: "BTC", name: "Bitcoin", family: "bitcoin", kind: "coin", decimals: 8 },
  { symbol: "ETH", name: "Ethereum", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "BNB", name: "BNB", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "SOL", name: "Solana", family: "solana", kind: "coin", decimals: 9 },
  { symbol: "TRX", name: "Tron", family: "tron", kind: "coin", decimals: 6 },
  { symbol: "XRP", name: "XRP", family: "xrp", kind: "coin", decimals: 6 },
  { symbol: "ADA", name: "Cardano", family: "cardano", kind: "coin", decimals: 6 },
  { symbol: "DOGE", name: "Dogecoin", family: "dogecoin", kind: "coin", decimals: 8 },
  { symbol: "LTC", name: "Litecoin", family: "litecoin", kind: "coin", decimals: 8 },
  { symbol: "BCH", name: "Bitcoin Cash", family: "bitcoin", kind: "coin", decimals: 8 },
  { symbol: "TON", name: "Toncoin", family: "ton", kind: "coin", decimals: 9 },
  { symbol: "DOT", name: "Polkadot", family: "polkadot", kind: "coin", decimals: 10 },
  { symbol: "AVAX", name: "Avalanche", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "ATOM", name: "Cosmos", family: "cosmos", kind: "coin", decimals: 6 },
  { symbol: "XLM", name: "Stellar", family: "stellar", kind: "coin", decimals: 7 },
  { symbol: "NEAR", name: "NEAR Protocol", family: "near", kind: "coin", decimals: 24 },
  { symbol: "APT", name: "Aptos", family: "aptos", kind: "coin", decimals: 8 },
  { symbol: "SUI", name: "Sui", family: "sui", kind: "coin", decimals: 9 },
  { symbol: "SEI", name: "Sei", family: "sei", kind: "coin", decimals: 6 },
  { symbol: "INJ", name: "Injective", family: "injective", kind: "coin", decimals: 18 },
  { symbol: "TIA", name: "Celestia", family: "celestia", kind: "coin", decimals: 6 },
  { symbol: "FIL", name: "Filecoin", family: "filecoin", kind: "coin", decimals: 18 },
  { symbol: "HBAR", name: "Hedera", family: "hedera", kind: "coin", decimals: 8 },
  { symbol: "VET", name: "VeChain", family: "vechain", kind: "coin", decimals: 18 },
  { symbol: "ALGO", name: "Algorand", family: "algorand", kind: "coin", decimals: 6 },
  { symbol: "EOS", name: "EOS", family: "eos", kind: "coin", decimals: 4 },
  { symbol: "XTZ", name: "Tezos", family: "tezos", kind: "coin", decimals: 6 },
  { symbol: "EGLD", name: "MultiversX", family: "multiversx", kind: "coin", decimals: 18 },
  { symbol: "KAS", name: "Kaspa", family: "kaspa", kind: "coin", decimals: 8 },
  { symbol: "ZEC", name: "Zcash", family: "zcash", kind: "coin", decimals: 8 },
  { symbol: "DASH", name: "Dash", family: "dash", kind: "coin", decimals: 8 },
  { symbol: "XMR", name: "Monero", family: "monero", kind: "coin", decimals: 12 },
];

/** Deterministic provider/synthetic fixtures, enough to exceed 350 total. */
export function generatedFixtures(): CurrencyFixture[] {
  const out: CurrencyFixture[] = [];
  const seen = new Set(liveDeclaredFixtures().map((f) => f.id));
  const targetGenerated = TARGET_FIXTURE_COUNT - CURRENCIES.length;

  const push = (f: CurrencyFixture) => {
    if (seen.has(f.id)) return;
    seen.add(f.id);
    out.push(f);
  };

  // Native assets: id = symbol, network = the asset's own chain.
  for (const s of NATIVE_SEEDS) {
    push({
      id: s.symbol,
      symbol: s.symbol,
      name: s.name,
      network: s.name,
      networkCode: "MAINNET",
      family: s.family,
      kind: "coin",
      decimals: s.decimals,
      provenance: "PROVIDER_FIXTURE",
      source: "synthetic provider catalogue",
      liveVerified: false,
      capabilities: caps({ exchange: true, swap: true }),
    });
  }

  // Tokens: the SAME symbol appears on many networks (symbol != network).
  for (const s of TOKEN_SEEDS) {
    for (const n of NETWORKS) {
      // Do not invent impossible families (e.g. an ERC20 token on SPL).
      if (s.family === "solana" && n.family !== "solana") continue;
      if (s.family === "tron" && n.family !== "tron") continue;
      if (s.family === "evm" && n.family !== "evm") continue;
      push({
        id: `${s.symbol}.${n.code}`,
        symbol: s.symbol,
        name: s.name,
        network: n.name,
        networkCode: n.code,
        family: n.family,
        kind: s.kind,
        decimals: s.decimals,
        provenance: "PROVIDER_FIXTURE",
        source: "synthetic provider catalogue",
        liveVerified: false,
        capabilities: caps({ exchange: true, swap: true }),
      });
      if (out.length >= targetGenerated) break;
    }
    if (out.length >= targetGenerated) break;
  }

  return out;
}

export function allFixtures(): CurrencyFixture[] {
  return [...liveDeclaredFixtures(), ...generatedFixtures()];
}

export function toCsv(rows: CurrencyFixture[]): string {
  const header = [
    "id",
    "symbol",
    "name",
    "network",
    "network_code",
    "family",
    "kind",
    "decimals",
    "provenance",
    "source",
    "live_verified",
    ...CAPABILITIES,
  ];
  const esc = (v: string | number | boolean) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.symbol,
        r.name,
        r.network,
        r.networkCode,
        r.family,
        r.kind,
        r.decimals,
        r.provenance,
        r.source,
        r.liveVerified,
        ...CAPABILITIES.map((c) => r.capabilities[c]),
      ]
        .map(esc)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}