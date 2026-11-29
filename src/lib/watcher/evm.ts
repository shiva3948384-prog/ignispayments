// EVM adapter — Ethereum, BNB Smart Chain, Polygon, Avalanche C-Chain.
// Uses plain JSON-RPC (eth_blockNumber / eth_getBalance / eth_call) against
// public nodes, so no API key or hosted indexer is required.
//
// Native coins (ETH/BNB/POL/AVAX) are read with eth_getBalance.
// ERC-20/BEP-20 tokens (USDT, USDC, DAI, LINK, ...) are read with a
// balanceOf(address) eth_call against the token contract.

import type { Currency } from "@/lib/currencies";
import { evmRpcUrls } from "@/lib/chains";
import { rpcCall } from "@/lib/rpc";
import type { BalanceReading, WatcherAdapter } from "./types";

function rpcUrls(currency: Currency): string[] {
  return evmRpcUrls(currency.networkCode);
}

// Function selector for balanceOf(address) = keccak256("balanceOf(address)")[0:4]
const BALANCE_OF_SELECTOR = "0x70a08231";

export const evmAdapter: WatcherAdapter = {
  supports: (currency) => currency.family === "evm" && rpcUrls(currency).length > 0,

  async getHeight(currency) {
    const hex = await rpcCall<string>(rpcUrls(currency), "eth_blockNumber", []);
    const height = Number.parseInt(hex, 16);
    return Number.isFinite(height) ? height : null;
  },

  async getReading(currency, address): Promise<BalanceReading> {
    const urls = rpcUrls(currency);

    if (currency.kind === "token" && currency.contract) {
      const data =
        BALANCE_OF_SELECTOR +
        address.replace(/^0x/, "").toLowerCase().padStart(64, "0");
      const hex = await rpcCall<string>(urls, "eth_call", [
        { to: currency.contract, data },
        "latest",
      ]);
      return { balance: hex && hex !== "0x" ? BigInt(hex) : 0n };
    }

    const hex = await rpcCall<string>(urls, "eth_getBalance", [address, "latest"]);
    return { balance: hex ? BigInt(hex) : 0n };
  },
};
