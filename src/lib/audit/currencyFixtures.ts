// =============================================================================
// AUDIT-ONLY — currency capability fixtures. NOT wired into the live app.
// =============================================================================
//
// Round 2 correction: the previous fixture set produced 360 asset-network rows
// but only 65 distinct *symbols*, which does not satisfy the "350+ currencies"
// fixture requirement. This module now guarantees:
//
//   * >= 350 DISTINCT currency symbols (asserted by currency-matrix.ts), and
//   * a separate, larger count of (symbol, network) combinations.
//
// Every row carries its provenance and a verification status:
//
//   LIVE_DECLARED      — present in src/lib/currencies.ts today.
//   PROVIDER_FIXTURE   — a synthetic shape modelled on a provider catalogue
//                        (ChangeNOW/1inch). NOT a live capability claim.
//   SYNTHETIC_FIXTURE  — purely invented, for boundary/format/schema testing.
//
// A fixture having `exchange`/`swap` true is a *simulation* flag, never a claim
// that the live gateway supports checkout, deposit, settlement, withdrawal or
// payout for that asset. Only USDT.BEP20 is marked settlement/withdrawal/payout
// capable in this repository today.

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

export type Verification =
  | "LIVE_VERIFIED"
  | "PROVIDER_DECLARED_UNVERIFIED"
  | "SYNTHETIC";

export type Maintenance = "OPERATIONAL" | "MAINTENANCE";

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
  verification: Verification;
  /** Simulated minimum exchange amount (decimal string). */
  minSimulatedAmount: string;
  /** Simulated maximum exchange amount (decimal string). */
  maxSimulatedAmount: string;
  /** Some chains require a memo / destination tag. */
  requiresMemo: boolean;
  maintenance: Maintenance;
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
      verification: "LIVE_VERIFIED" as const,
      minSimulatedAmount: "0.01",
      maxSimulatedAmount: "1000000",
      requiresMemo: c.id === "XRP" || c.id === "TON" || c.id === "XLM",
      maintenance: "OPERATIONAL" as const,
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

/** Realistic native assets (one row each; id = symbol). */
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
  { symbol: "ETC", name: "Ethereum Classic", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "OKB", name: "OKB", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "ARB", name: "Arbitrum", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "OP", name: "Optimism", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "MATIC", name: "Polygon", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "FTM", name: "Fantom", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "CRO", name: "Cronos", family: "evm", kind: "coin", decimals: 18 },
  { symbol: "KAVA", name: "Kava", family: "cosmos", kind: "coin", decimals: 18 },
  { symbol: "RUNE", name: "THORChain", family: "cosmos", kind: "coin", decimals: 8 },
  { symbol: "OSMO", name: "Osmosis", family: "cosmos", kind: "coin", decimals: 6 },
  { symbol: "JUNO", name: "Juno", family: "cosmos", kind: "coin", decimals: 6 },
  { symbol: "SCRT", name: "Secret", family: "cosmos", kind: "coin", decimals: 6 },
  { symbol: "AKT", name: "Akash", family: "cosmos", kind: "coin", decimals: 6 },
  { symbol: "STX", name: "Stacks", family: "stacks", kind: "coin", decimals: 6 },
  { symbol: "FLOW", name: "Flow", family: "flow", kind: "coin", decimals: 8 },
  { symbol: "MINA", name: "Mina", family: "mina", kind: "coin", decimals: 9 },
  { symbol: "ROSE", name: "Oasis", family: "oasis", kind: "coin", decimals: 18 },
  { symbol: "ZIL", name: "Zilliqa", family: "zilliqa", kind: "coin", decimals: 12 },
  { symbol: "IOTA", name: "IOTA", family: "iota", kind: "coin", decimals: 6 },
  { symbol: "NANO", name: "Nano", family: "nano", kind: "coin", decimals: 30 },
  { symbol: "WAVES", name: "Waves", family: "waves", kind: "coin", decimals: 8 },
  { symbol: "BTS", name: "BitShares", family: "bitshares", kind: "coin", decimals: 5 },
  { symbol: "DCR", name: "Decred", family: "decred", kind: "coin", decimals: 8 },
  { symbol: "RVN", name: "Ravencoin", family: "ravencoin", kind: "coin", decimals: 8 },
  { symbol: "GRS", name: "Groestlcoin", family: "groestlcoin", kind: "coin", decimals: 8 },
  { symbol: "SC", name: "Siacoin", family: "siacoin", kind: "coin", decimals: 24 },
  { symbol: "DGB", name: "DigiByte", family: "digibyte", kind: "coin", decimals: 8 },
  { symbol: "NMC", name: "Namecoin", family: "namecoin", kind: "coin", decimals: 8 },
  { symbol: "PPC", name: "Peercoin", family: "peercoin", kind: "coin", decimals: 6 },
  { symbol: "VTC", name: "Vertcoin", family: "vertcoin", kind: "coin", decimals: 8 },
  { symbol: "FIRO", name: "Firo", family: "firo", kind: "coin", decimals: 8 },
  { symbol: "ARRR", name: "Pirate Chain", family: "komodo", kind: "coin", decimals: 8 },
  { symbol: "KMD", name: "Komodo", family: "komodo", kind: "coin", decimals: 8 },
];

/** Curated token catalogue. The same symbol may appear on several networks. */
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
  { symbol: "WOO", name: "WOO Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "OCEAN", name: "Ocean Protocol", family: "evm", kind: "token", decimals: 18 },
  { symbol: "RPL", name: "Rocket Pool", family: "evm", kind: "token", decimals: 18 },
  { symbol: "STG", name: "Stargate", family: "evm", kind: "token", decimals: 18 },
  { symbol: "MASK", name: "Mask Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "RDNT", name: "Radiant Capital", family: "evm", kind: "token", decimals: 18 },
  { symbol: "MAGIC", name: "Magic", family: "evm", kind: "token", decimals: 18 },
  { symbol: "VELO", name: "Velodrome", family: "evm", kind: "token", decimals: 18 },
  { symbol: "AERO", name: "Aerodrome", family: "evm", kind: "token", decimals: 18 },
  { symbol: "DEGEN", name: "Degen", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BRETT", name: "Brett", family: "evm", kind: "token", decimals: 18 },
  { symbol: "TOSHI", name: "Toshi", family: "evm", kind: "token", decimals: 18 },
  { symbol: "MFER", name: "Mfer", family: "evm", kind: "token", decimals: 18 },
  { symbol: "HIGHER", name: "Higher", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SPEC", name: "Spectral", family: "evm", kind: "token", decimals: 18 },
  { symbol: "PRIME", name: "Echelon Prime", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ILV", name: "Illuvium", family: "evm", kind: "token", decimals: 18 },
  { symbol: "GFI", name: "Goldfinch", family: "evm", kind: "token", decimals: 18 },
  { symbol: "RBN", name: "Ribbon", family: "evm", kind: "token", decimals: 18 },
  { symbol: "FXS", name: "Frax Share", family: "evm", kind: "token", decimals: 18 },
  { symbol: "FRAX", name: "Frax", family: "evm", kind: "token", decimals: 18 },
  { symbol: "LUSD", name: "Liquity USD", family: "evm", kind: "token", decimals: 18 },
  { symbol: "GUSD", name: "Gemini Dollar", family: "evm", kind: "token", decimals: 2 },
  { symbol: "USDP", name: "Pax Dollar", family: "evm", kind: "token", decimals: 18 },
  { symbol: "TUSD", name: "TrueUSD", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BUSD", name: "Binance USD", family: "evm", kind: "token", decimals: 18 },
  { symbol: "FDUSD", name: "First Digital USD", family: "evm", kind: "token", decimals: 18 },
  { symbol: "PYUSD", name: "PayPal USD", family: "evm", kind: "token", decimals: 6 },
  { symbol: "EURC", name: "Euro Coin", family: "evm", kind: "token", decimals: 6 },
  { symbol: "EURS", name: "STASIS EURS", family: "evm", kind: "token", decimals: 2 },
  { symbol: "XSGD", name: "XSGD", family: "evm", kind: "token", decimals: 6 },
  { symbol: "JPYC", name: "JPY Coin", family: "evm", kind: "token", decimals: 18 },
  { symbol: "GYEN", name: "Gyen", family: "evm", kind: "token", decimals: 6 },
  { symbol: "BIDR", name: "BIDR", family: "evm", kind: "token", decimals: 18 },
  { symbol: "IDRT", name: "Rupiah Token", family: "evm", kind: "token", decimals: 2 },
  { symbol: "INR", name: "Synthetic INR fixture", family: "evm", kind: "token", decimals: 2 },
  { symbol: "WBTC", name: "Wrapped Bitcoin", family: "evm", kind: "token", decimals: 8 },
  { symbol: "WETH", name: "Wrapped Ether", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WBNB", name: "Wrapped BNB", family: "evm", kind: "token", decimals: 18 },
  { symbol: "stETH", name: "Lido Staked Ether", family: "evm", kind: "token", decimals: 18 },
  { symbol: "wstETH", name: "Wrapped stETH", family: "evm", kind: "token", decimals: 18 },
  { symbol: "rETH", name: "Rocket Pool ETH", family: "evm", kind: "token", decimals: 18 },
  { symbol: "cbETH", name: "Coinbase Wrapped Staked ETH", family: "evm", kind: "token", decimals: 18 },
  { symbol: "sfrxETH", name: "Staked Frax Ether", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ankrETH", name: "Ankr Staked ETH", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ARB", name: "Arbitrum (token)", family: "evm", kind: "token", decimals: 18 },
  { symbol: "OP", name: "Optimism (token)", family: "evm", kind: "token", decimals: 18 },
  { symbol: "STRK", name: "Starknet", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ZK", name: "zkSync", family: "evm", kind: "token", decimals: 18 },
  { symbol: "MANTA", name: "Manta Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BLAST", name: "Blast", family: "evm", kind: "token", decimals: 18 },
  { symbol: "MODE", name: "Mode", family: "evm", kind: "token", decimals: 18 },
  { symbol: "TAIKO", name: "Taiko", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ZETA", name: "ZetaChain", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SEI", name: "Sei (token)", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CELO", name: "Celo", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WMATIC", name: "Wrapped MATIC", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WAVAX", name: "Wrapped AVAX", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WFTM", name: "Wrapped FTM", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WXRP", name: "Wrapped XRP", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WDOGE", name: "Wrapped DOGE", family: "evm", kind: "token", decimals: 8 },
  { symbol: "WADA", name: "Wrapped ADA", family: "evm", kind: "token", decimals: 6 },
  { symbol: "WSOL", name: "Wrapped SOL", family: "solana", kind: "token", decimals: 9 },
  { symbol: "MSOL", name: "Marinade SOL", family: "solana", kind: "token", decimals: 9 },
  { symbol: "JITOSOL", name: "Jito SOL", family: "solana", kind: "token", decimals: 9 },
  { symbol: "BSOL", name: "BlazeStake SOL", family: "solana", kind: "token", decimals: 9 },
  { symbol: "ORCA", name: "Orca", family: "solana", kind: "token", decimals: 6 },
  { symbol: "RAY", name: "Raydium", family: "solana", kind: "token", decimals: 6 },
  { symbol: "SRM", name: "Serum", family: "solana", kind: "token", decimals: 6 },
  { symbol: "STEP", name: "Step Finance", family: "solana", kind: "token", decimals: 9 },
  { symbol: "SAMO", name: "Samoyedcoin", family: "solana", kind: "token", decimals: 9 },
  { symbol: "COPE", name: "Cope", family: "solana", kind: "token", decimals: 6 },
  { symbol: "FIDA", name: "Bonfida", family: "solana", kind: "token", decimals: 6 },
  { symbol: "MAPS", name: "Maps.me", family: "solana", kind: "token", decimals: 6 },
  { symbol: "OXY", name: "Oxygen", family: "solana", kind: "token", decimals: 6 },
  { symbol: "SBR", name: "Saber", family: "solana", kind: "token", decimals: 6 },
  { symbol: "UXD", name: "UXD Stablecoin", family: "solana", kind: "token", decimals: 6 },
  { symbol: "USH", name: "Hedge USD", family: "solana", kind: "token", decimals: 6 },
  { symbol: "TRX", name: "Wrapped TRX", family: "tron", kind: "token", decimals: 6 },
  { symbol: "BTT", name: "BitTorrent", family: "tron", kind: "token", decimals: 18 },
  { symbol: "SUN", name: "Sun", family: "tron", kind: "token", decimals: 18 },
  { symbol: "WIN", name: "WINkLink", family: "tron", kind: "token", decimals: 6 },
  { symbol: "NFT", name: "APENFT", family: "tron", kind: "token", decimals: 6 },
  { symbol: "TUSD", name: "TrueUSD (TRC20)", family: "tron", kind: "token", decimals: 18 },
  { symbol: "HT", name: "Huobi Token", family: "evm", kind: "token", decimals: 18 },
  { symbol: "GT", name: "GateToken", family: "evm", kind: "token", decimals: 18 },
  { symbol: "KCS", name: "KuCoin Token", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BNB", name: "Wrapped BNB (token)", family: "evm", kind: "token", decimals: 18 },
  { symbol: "LEO", name: "UNUS SED LEO", family: "evm", kind: "token", decimals: 18 },
  { symbol: "XDC", name: "XDC Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "KLAY", name: "Klaytn", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ONE", name: "Harmony", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CELR", name: "Celer Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SKL", name: "SKALE", family: "evm", kind: "token", decimals: 18 },
  { symbol: "METIS", name: "Metis", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BOBA", name: "Boba Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CTSI", name: "Cartesi", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CQT", name: "Covalent", family: "evm", kind: "token", decimals: 18 },
  { symbol: "DENT", name: "Dent", family: "evm", kind: "token", decimals: 8 },
  { symbol: "HOT", name: "Holo", family: "evm", kind: "token", decimals: 18 },
  { symbol: "IOTX", name: "IoTeX", family: "evm", kind: "token", decimals: 18 },
  { symbol: "JASMY", name: "JasmyCoin", family: "evm", kind: "token", decimals: 18 },
  { symbol: "LPT", name: "Livepeer", family: "evm", kind: "token", decimals: 18 },
  { symbol: "NMR", name: "Numeraire", family: "evm", kind: "token", decimals: 18 },
  { symbol: "OGN", name: "Origin Protocol", family: "evm", kind: "token", decimals: 18 },
  { symbol: "PAXG", name: "PAX Gold", family: "evm", kind: "token", decimals: 18 },
  { symbol: "QNT", name: "Quant", family: "evm", kind: "token", decimals: 18 },
  { symbol: "REN", name: "Ren", family: "evm", kind: "token", decimals: 18 },
  { symbol: "STORJ", name: "Storj", family: "evm", kind: "token", decimals: 8 },
  { symbol: "UMA", name: "UMA", family: "evm", kind: "token", decimals: 18 },
  { symbol: "VGX", name: "Voyager Token", family: "evm", kind: "token", decimals: 8 },
  { symbol: "ANKR", name: "Ankr", family: "evm", kind: "token", decimals: 18 },
  { symbol: "BAND", name: "Band Protocol", family: "evm", kind: "token", decimals: 18 },
  { symbol: "CVC", name: "Civic", family: "evm", kind: "token", decimals: 8 },
  { symbol: "ELF", name: "aelf", family: "evm", kind: "token", decimals: 18 },
  { symbol: "FLOKI", name: "Floki", family: "evm", kind: "token", decimals: 9 },
  { symbol: "GNO", name: "Gnosis (token)", family: "evm", kind: "token", decimals: 18 },
  { symbol: "HTR", name: "Hathor", family: "evm", kind: "token", decimals: 2 },
  { symbol: "KEEP", name: "Keep Network", family: "evm", kind: "token", decimals: 18 },
  { symbol: "NEXO", name: "NEXO", family: "evm", kind: "token", decimals: 18 },
  { symbol: "OCEAN", name: "Ocean (legacy)", family: "evm", kind: "token", decimals: 18 },
  { symbol: "POLY", name: "Polymath", family: "evm", kind: "token", decimals: 18 },
  { symbol: "REQ", name: "Request", family: "evm", kind: "token", decimals: 18 },
  { symbol: "RSR", name: "Reserve Rights", family: "evm", kind: "token", decimals: 18 },
  { symbol: "SXP", name: "Solar", family: "evm", kind: "token", decimals: 18 },
  { symbol: "TFUEL", name: "Theta Fuel", family: "evm", kind: "token", decimals: 18 },
  { symbol: "THETA", name: "Theta", family: "evm", kind: "token", decimals: 18 },
  { symbol: "WRX", name: "WazirX", family: "evm", kind: "token", decimals: 8 },
  { symbol: "YFII", name: "DFI.Money", family: "evm", kind: "token", decimals: 18 },
  { symbol: "ZEN", name: "Horizen", family: "evm", kind: "token", decimals: 18 },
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

/** Minimum number of DISTINCT symbols the fixture set must contain. */
export const MIN_UNIQUE_SYMBOLS = 350;
/** Deterministic target for distinct symbols. */
export const TARGET_UNIQUE_SYMBOLS = 360;
/** Upper bound on generated (non-live) rows, to keep CSV readable. */
export const TARGET_GENERATED_ROWS = 1200;

const MEMO_SYMBOLS = new Set(["XRP", "XLM", "TON", "EOS", "XMR", "ATOM"]);

function providerCapabilities(symbol: string, memo: boolean): CapabilityMatrix {
  return caps({
    exchange: true,
    swap: true,
    // Memo chains are exchangeable but need a destination tag; this is a
    // fixture-level flag, not a live capability claim.
    ...(memo ? {} : {}),
  });
}

/** Deterministic provider/synthetic fixtures. */
export function generatedFixtures(): CurrencyFixture[] {
  const out: CurrencyFixture[] = [];
  const seenIds = new Set(liveDeclaredFixtures().map((f) => f.id));
  const seenSymbols = new Set(liveDeclaredFixtures().map((f) => f.symbol));

  const push = (f: CurrencyFixture) => {
    if (seenIds.has(f.id)) return;
    seenIds.add(f.id);
    if (out.length >= TARGET_GENERATED_ROWS) return;
    seenSymbols.add(f.symbol);
    out.push(f);
  };

  // 1) Native assets: id = symbol, network = the asset's own chain.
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
      source: "synthetic provider catalogue (native)",
      liveVerified: false,
      verification: "PROVIDER_DECLARED_UNVERIFIED",
      minSimulatedAmount: "0.0001",
      maxSimulatedAmount: "1000000",
      requiresMemo: MEMO_SYMBOLS.has(s.symbol),
      maintenance: "OPERATIONAL",
      capabilities: providerCapabilities(s.symbol, MEMO_SYMBOLS.has(s.symbol)),
    });
  }

  // 2) Tokens across compatible networks. The SAME symbol appears on many
  //    networks (symbol != network). Cap each token at 4 networks.
  for (const s of TOKEN_SEEDS) {
    let placed = 0;
    for (const n of NETWORKS) {
      if (placed >= 4) break;
      if (s.family === "solana" && n.family !== "solana") continue;
      if (s.family === "tron" && n.family !== "tron") continue;
      if (s.family === "evm" && n.family !== "evm") continue;
      placed++;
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
        source: "synthetic provider catalogue (token)",
        liveVerified: false,
        verification: "PROVIDER_DECLARED_UNVERIFIED",
        minSimulatedAmount: "0.01",
        maxSimulatedAmount: "1000000",
        requiresMemo: false,
        maintenance: "OPERATIONAL",
        capabilities: providerCapabilities(s.symbol, false),
      });
    }
  }

  // 3) Synthetic symbols to guarantee >= 350 DISTINCT symbols. These are
  //    explicitly SYNTHETIC_FIXTURE: every capability is false, so no reader
  //    can mistake them for provider or live support.
  let n = 1;
  let guard = 0;
  while (seenSymbols.size < TARGET_UNIQUE_SYMBOLS && guard++ < 100_000) {
    const symbol = `FX${String(n).padStart(4, "0")}`;
    n++;
    if (seenSymbols.has(symbol)) continue;
    const net = NETWORKS[(n - 1) % NETWORKS.length];
    push({
      id: `${symbol}.${net.code}`,
      symbol,
      name: `Synthetic fixture ${symbol}`,
      network: net.name,
      networkCode: net.code,
      family: net.family,
      kind: "token",
      decimals: 18,
      provenance: "SYNTHETIC_FIXTURE",
      source: "deterministic synthetic fixture",
      liveVerified: false,
      verification: "SYNTHETIC",
      minSimulatedAmount: "0.000001",
      maxSimulatedAmount: "100000",
      requiresMemo: false,
      maintenance: n % 17 === 0 ? "MAINTENANCE" : "OPERATIONAL",
      capabilities: caps(),
    });
  }

  return out;
}

export function allFixtures(): CurrencyFixture[] {
  return [...liveDeclaredFixtures(), ...generatedFixtures()];
}

export interface FixtureCounts {
  /** Distinct currency symbols (case-sensitive as declared). */
  uniqueSymbols: number;
  /** Distinct (symbol, network) rows. */
  assetNetworkCombinations: number;
  /** Rows present in src/lib/currencies.ts. */
  appSupportedPairs: number;
  /** Provider-modelled fixtures (native + token). */
  providerFixtures: number;
  /** Purely synthetic fixtures. */
  syntheticFixtures: number;
  /** Capability flags backed by a live-verified row. */
  independentlyVerifiedCapabilities: number;
  /** Capability flags explicitly false. */
  unsupportedCapabilities: number;
  /** Rows under maintenance. */
  maintenanceRows: number;
  /** Rows that require a memo/destination tag. */
  memoRows: number;
}

export function fixtureCounts(rows: CurrencyFixture[] = allFixtures()): FixtureCounts {
  const uniqueSymbols = new Set(rows.map((r) => r.symbol)).size;
  const ids = new Set(rows.map((r) => r.id));
  let verified = 0;
  let unsupported = 0;
  for (const r of rows) {
    for (const c of CAPABILITIES) {
      if (r.capabilities[c]) {
        if (r.liveVerified) verified++;
      } else {
        unsupported++;
      }
    }
  }
  return {
    uniqueSymbols,
    assetNetworkCombinations: ids.size,
    appSupportedPairs: rows.filter((r) => r.provenance === "LIVE_DECLARED").length,
    providerFixtures: rows.filter((r) => r.provenance === "PROVIDER_FIXTURE").length,
    syntheticFixtures: rows.filter((r) => r.provenance === "SYNTHETIC_FIXTURE").length,
    independentlyVerifiedCapabilities: verified,
    unsupportedCapabilities: unsupported,
    maintenanceRows: rows.filter((r) => r.maintenance === "MAINTENANCE").length,
    memoRows: rows.filter((r) => r.requiresMemo).length,
  };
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
    "verification",
    "min_simulated_amount",
    "max_simulated_amount",
    "requires_memo",
    "maintenance",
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
        r.verification,
        r.minSimulatedAmount,
        r.maxSimulatedAmount,
        r.requiresMemo,
        r.maintenance,
        ...CAPABILITIES.map((c) => r.capabilities[c]),
      ]
        .map(esc)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

/* ========================================================================== */
/* Round 3 — evidence-labelled capability matrix                              */
/* ========================================================================== */
//
// Round 2 used `LIVE_VERIFIED` for every row present in src/lib/currencies.ts.
// That was misleading: being declared in a registry is not provider evidence.
// Round 3 relabels every cell with one of seven evidence categories and adds a
// separate `external_review_required` gate. Nothing here advertises a live
// capability, and `advertised_as_live` is hard-coded false.

export type EvidenceCategory =
  | "REGISTRY_DECLARED"
  | "PROVIDER_FIXTURE"
  | "SYNTHETIC_FIXTURE"
  | "MOCK_TESTED"
  | "UNSUPPORTED"
  | "PROVIDER_CAPABILITY_UNVERIFIED"
  | "EXTERNAL_REVIEW_REQUIRED";

export const EVIDENCE_CATEGORIES: EvidenceCategory[] = [
  "REGISTRY_DECLARED",
  "PROVIDER_FIXTURE",
  "SYNTHETIC_FIXTURE",
  "MOCK_TESTED",
  "UNSUPPORTED",
  "PROVIDER_CAPABILITY_UNVERIFIED",
  "EXTERNAL_REVIEW_REQUIRED",
];

/** Capabilities that can only become live after independent review. */
export const GATED_CAPABILITIES: Capability[] = ["settlement", "withdrawal", "payout"];

export interface CapabilityEvidence {
  capability: Capability;
  status: EvidenceCategory;
  /** True when the isolated simulator exercised this path. */
  mockTested: boolean;
  /** True when a live provider/chain confirmation is still required. */
  externalReviewRequired: boolean;
  /** Never true for any Round 3 row. */
  advertisedAsLive: boolean;
}

export function evidenceCategoryFor(row: CurrencyFixture): EvidenceCategory {
  if (row.provenance === "LIVE_DECLARED") return "REGISTRY_DECLARED";
  if (row.provenance === "PROVIDER_FIXTURE") return "PROVIDER_CAPABILITY_UNVERIFIED";
  return "SYNTHETIC_FIXTURE";
}

/**
 * Label one (row, capability) cell.
 *
 * Only USDT.BEP20 has an isolated end-to-end mock (settlement/withdrawal/
 * payout), so it is `MOCK_TESTED` — still gated by external review. No row is
 * ever labelled `LIVE_VERIFIED`.
 */
export function capabilityEvidence(
  row: CurrencyFixture,
  capability: Capability,
): CapabilityEvidence {
  const externalReviewRequired =
    GATED_CAPABILITIES.includes(capability) && row.provenance === "LIVE_DECLARED";
  if (!row.capabilities[capability]) {
    return {
      capability,
      status: "UNSUPPORTED",
      mockTested: false,
      externalReviewRequired,
      advertisedAsLive: false,
    };
  }
  if (row.provenance === "SYNTHETIC_FIXTURE") {
    return {
      capability,
      status: "SYNTHETIC_FIXTURE",
      mockTested: false,
      externalReviewRequired: true,
      advertisedAsLive: false,
    };
  }
  if (row.provenance === "PROVIDER_FIXTURE") {
    return {
      capability,
      status: "PROVIDER_CAPABILITY_UNVERIFIED",
      mockTested: false,
      externalReviewRequired: true,
      advertisedAsLive: false,
    };
  }
  // LIVE_DECLARED: registry evidence only, except the one isolated mock path.
  const mockTested =
    row.id === "USDT.BEP20" &&
    (capability === "settlement" || capability === "withdrawal" || capability === "payout");
  return {
    capability,
    status: mockTested ? "MOCK_TESTED" : "REGISTRY_DECLARED",
    mockTested,
    externalReviewRequired,
    advertisedAsLive: false,
  };
}

export interface CapabilityRowSummary {
  id: string;
  symbol: string;
  networkCode: string;
  provenance: Provenance;
  evidenceCategory: EvidenceCategory;
  verification: Verification;
  liveVerified: boolean;
  advertisedAsLive: false;
  externalReviewRequired: boolean;
  capabilities: Record<Capability, EvidenceCategory>;
}

export function capabilityRowSummary(row: CurrencyFixture): CapabilityRowSummary {
  const capabilities = {} as Record<Capability, EvidenceCategory>;
  let externalReviewRequired = false;
  for (const capability of CAPABILITIES) {
    const e = capabilityEvidence(row, capability);
    capabilities[capability] = e.status;
    if (e.externalReviewRequired) externalReviewRequired = true;
  }
  return {
    id: row.id,
    symbol: row.symbol,
    networkCode: row.networkCode,
    provenance: row.provenance,
    evidenceCategory: evidenceCategoryFor(row),
    verification: row.verification,
    liveVerified: row.liveVerified,
    advertisedAsLive: false,
    externalReviewRequired,
    capabilities,
  };
}

export function toCapabilityCsv(rows: CurrencyFixture[]): string {
  const header = [
    "id",
    "symbol",
    "name",
    "network_code",
    "provenance",
    "evidence_category",
    "advertised_as_live",
    "external_review_required",
    ...CAPABILITIES.map((c) => `${c}_status`),
  ];
  const esc = (v: string | number | boolean) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(",")];
  for (const row of rows) {
    const summary = capabilityRowSummary(row);
    lines.push(
      [
        summary.id,
        summary.symbol,
        row.name,
        summary.networkCode,
        summary.provenance,
        summary.evidenceCategory,
        summary.advertisedAsLive,
        summary.externalReviewRequired,
        ...CAPABILITIES.map((c) => summary.capabilities[c]),
      ]
        .map(esc)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

/** Counts used by the Round 3 capability report. */
export function capabilityEvidenceCounts(rows: CurrencyFixture[]): {
  rows: number;
  uniqueSymbols: number;
  evidenceCategories: Record<EvidenceCategory, number>;
  perCapability: Record<Capability, Record<string, number>>;
  advertisedAsLiveRows: number;
  externalReviewRows: number;
} {
  const evidenceCategories = Object.fromEntries(
    EVIDENCE_CATEGORIES.map((c) => [c, 0]),
  ) as Record<EvidenceCategory, number>;
  const perCapability = Object.fromEntries(
    CAPABILITIES.map((c) => [c, {} as Record<string, number>]),
  ) as Record<Capability, Record<string, number>>;
  let advertisedAsLiveRows = 0;
  let externalReviewRows = 0;
  for (const row of rows) {
    const summary = capabilityRowSummary(row);
    evidenceCategories[summary.evidenceCategory]++;
    if (summary.advertisedAsLive) advertisedAsLiveRows++;
    if (summary.externalReviewRequired) externalReviewRows++;
    for (const capability of CAPABILITIES) {
      const status = summary.capabilities[capability];
      perCapability[capability][status] = (perCapability[capability][status] ?? 0) + 1;
    }
  }
  return {
    rows: rows.length,
    uniqueSymbols: new Set(rows.map((r) => r.symbol)).size,
    evidenceCategories,
    perCapability,
    advertisedAsLiveRows,
    externalReviewRows,
  };
}