// Chain metadata shared by the wallet, watcher and sweep engines.
//
// A "chain key" groups currencies that live on the same settlement chain, so a
// single sweep destination / tip-height cache entry covers all of them:
//   * EVM      -> per network code (ETH + every ERC-20 share one chain)
//   * Tron     -> one chain (TRX + TRC-20)
//   * Solana   -> one chain (SOL + SPL)
//   * UTXO/TON -> per coin, since each is its own chain

import { CURRENCIES, type ChainFamily, type Currency } from "./currencies";

export function chainKey(currency: Currency): string {
  switch (currency.family) {
    case "evm":
      return `evm:${currency.networkCode}`;
    case "tron":
      return "tron";
    case "solana":
      return "solana";
    default:
      return currency.id;
  }
}

export type EvmNetwork = {
  chainId: number;
  rpcEnv: string;
  rpcDefault: string;
  /**
   * Ordered fallback endpoints tried when the primary one fails or is rate
   * limited. Cloudflare Worker egress is often 429'd by shared public nodes, so
   * a single endpoint is not reliable enough for the gas/sweep reads.
   */
  rpcFallbacks?: string[];
};

export const EVM_NETWORKS: Record<string, EvmNetwork> = {
  ERC20: {
    chainId: 1,
    rpcEnv: "EVM_RPC_ETH",
    rpcDefault: "https://ethereum-rpc.publicnode.com",
    rpcFallbacks: [
      "https://eth.llamarpc.com",
      "https://ethereum.publicnode.com",
      "https://eth.drpc.org",
      "https://1rpc.io/eth",
    ],
  },
  BEP20: {
    chainId: 56,
    rpcEnv: "EVM_RPC_BNB",
    // Binance's own dataseed is the most reliable from Worker egress; the
    // publicnode endpoint is kept last because it rate-limits shared IPs.
    rpcDefault: "https://bsc-dataseed.binance.org",
    rpcFallbacks: [
      "https://bsc-dataseed1.defibit.io",
      "https://bsc-dataseed1.ninicoin.io",
      "https://bsc-mainnet.public.blastapi.io",
      "https://bsc.drpc.org",
      "https://bsc-rpc.publicnode.com",
    ],
  },
  POLYGON: {
    chainId: 137,
    rpcEnv: "EVM_RPC_POL",
    rpcDefault: "https://polygon-bor-rpc.publicnode.com",
    rpcFallbacks: [
      "https://polygon-rpc.com",
      "https://polygon.drpc.org",
      "https://1rpc.io/matic",
    ],
  },
  AVAXC: {
    chainId: 43114,
    rpcEnv: "EVM_RPC_AVAX",
    rpcDefault: "https://avalanche-c-chain-rpc.publicnode.com",
    rpcFallbacks: [
      "https://api.avax.network/ext/bc/C/rpc",
      "https://avax.drpc.org",
      "https://1rpc.io/avax/c",
    ],
  },
};

export function evmNetwork(networkCode: string): EvmNetwork | undefined {
  return EVM_NETWORKS[networkCode];
}

export function evmChainId(networkCode: string): number | null {
  return EVM_NETWORKS[networkCode]?.chainId ?? null;
}

/**
 * Ordered RPC endpoints for a network: an explicit env override first (if set),
 * then the primary default, then the fallbacks. De-duplicated and normalised.
 */
export function evmRpcUrls(networkCode: string): string[] {
  const net = EVM_NETWORKS[networkCode];
  if (!net) return [];
  const configured = process.env[net.rpcEnv]?.trim();
  const candidates = [configured, net.rpcDefault, ...(net.rpcFallbacks ?? [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of candidates) {
    if (!c) continue;
    const clean = c.replace(/\/$/, "");
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function evmRpcUrl(networkCode: string): string {
  return evmRpcUrls(networkCode)[0] ?? "";
}

export type ChainInfo = {
  chainKey: string;
  label: string;
  family: ChainFamily;
};

/** Every settlement chain, de-duplicated, for the sweep-destination picker. */
export function listChains(): ChainInfo[] {
  const seen = new Map<string, ChainInfo>();
  for (const c of CURRENCIES) {
    const ck = chainKey(c);
    if (seen.has(ck)) continue;
    seen.set(ck, {
      chainKey: ck,
      label: c.networkCode === "MAINNET" ? c.name : c.network,
      family: c.family,
    });
  }
  return [...seen.values()];
}

/** Light address sanity check so a merchant can't mix up chains. */
export function validateSweepAddress(family: ChainFamily, raw: string): string | null {
  const a = raw.trim();
  if (!a) return "Address is required.";
  switch (family) {
    case "evm":
      return /^0x[0-9a-fA-F]{40}$/.test(a) ? null : "Enter a 0x… EVM address.";
    case "tron":
      return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a) ? null : "Enter a T… Tron address.";
    case "solana":
      return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) ? null : "Enter a Solana address.";
    case "bitcoin":
      return /^(bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(a) ||
        /^(bitcoincash:)?(q|p)[a-z0-9]{41}$/.test(a)
        ? null
        : "Enter a Bitcoin / Bitcoin Cash address.";
    case "litecoin":
      return /^(ltc1|[LM3])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(a)
        ? null
        : "Enter a Litecoin address.";
    case "dogecoin":
      return /^D[5-9A-HJ-NP-U][1-9A-HJ-NP-Za-km-z]{32}$/.test(a)
        ? null
        : "Enter a Dogecoin address.";
    case "ton":
      return /^(EQ|UQ|kQ|kf|0:)[A-Za-z0-9_\-:]{40,}$/.test(a)
        ? null
        : "Enter a TON address.";
    default:
      return "Unsupported chain.";
  }
}
