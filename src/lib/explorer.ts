// Block-explorer links for the checkout UI, so a buyer can independently verify
// a transaction on-chain. All links are public and keyless.

import { evmChainId } from "./chains";
import type { Currency } from "./currencies";

const EVM_EXPLORERS: Record<number, string> = {
  1: "https://etherscan.io",
  56: "https://bscscan.com",
  137: "https://polygonscan.com",
  43114: "https://snowtrace.io",
};

/** URL prefix for a transaction, e.g. "https://mempool.space/tx/". */
export function txUrlPrefix(currency: Currency): string | null {
  switch (currency.family) {
    case "bitcoin":
      return currency.id === "BCH"
        ? "https://blockchair.com/bitcoin-cash/transaction/"
        : "https://mempool.space/tx/";
    case "litecoin":
      return "https://litecoinspace.org/tx/";
    case "dogecoin":
      return "https://dogechain.info/tx/";
    case "tron":
      return "https://tronscan.org/#/transaction/";
    case "solana":
      return "https://solscan.io/tx/";
    case "ton":
      return "https://tonviewer.com/transaction/";
    case "evm": {
      const id = evmChainId(currency.networkCode);
      const base = id ? EVM_EXPLORERS[id] : undefined;
      return base ? `${base}/tx/` : null;
    }
  }
}

/** URL prefix for an address, e.g. "https://etherscan.io/address/". */
export function addressUrlPrefix(currency: Currency): string | null {
  switch (currency.family) {
    case "bitcoin":
      return currency.id === "BCH"
        ? "https://blockchair.com/bitcoin-cash/address/"
        : "https://mempool.space/address/";
    case "litecoin":
      return "https://litecoinspace.org/address/";
    case "dogecoin":
      return "https://dogechain.info/address/";
    case "tron":
      return "https://tronscan.org/#/address/";
    case "solana":
      return "https://solscan.io/account/";
    case "ton":
      return "https://tonviewer.com/";
    case "evm": {
      const id = evmChainId(currency.networkCode);
      const base = id ? EVM_EXPLORERS[id] : undefined;
      return base ? `${base}/address/` : null;
    }
  }
}

/** Full transaction link, or null when the chain has no known explorer. */
export function txUrl(currency: Currency, txid: string): string | null {
  const prefix = txUrlPrefix(currency);
  return prefix ? prefix + encodeURIComponent(txid) : null;
}
