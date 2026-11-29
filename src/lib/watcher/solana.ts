// Solana adapter — native SOL and SPL tokens (e.g. USDC.SOL).
//
//   - tip height:  getBlockHeight
//   - SOL balance: getBalance                     (lamports)
//   - SPL balance: getTokenAccountsByOwner{mint}  (jsonParsed token amounts)
//
// Uses the public mainnet RPC by default; override with SOLANA_RPC_URL.

import type { Currency } from "@/lib/currencies";
import { postJson } from "./http";
import type { BalanceReading, WatcherAdapter } from "./types";

function rpcUrl(): string {
  return (process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com").trim();
}

type RpcResponse<T> = { result?: T; error?: { message?: string } };
type TokenAccounts = {
  value?: Array<{
    account?: { data?: { parsed?: { info?: { tokenAmount?: { amount?: string } } } } };
  }>;
};

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await postJson<RpcResponse<T>>(rpcUrl(), {
    jsonrpc: "2.0",
    id: 1,
    method,
    params,
  });
  if (res.error) throw new Error(`Solana RPC ${method} failed: ${res.error.message ?? "unknown error"}`);
  return res.result as T;
}

export const solanaAdapter: WatcherAdapter = {
  supports: (currency) => currency.family === "solana",

  async getHeight() {
    const height = await rpc<number>("getBlockHeight", []);
    return Number.isFinite(height) ? height : null;
  },

  async getReading(currency: Currency, address): Promise<BalanceReading> {
    if (currency.kind === "token" && currency.contract) {
      const res = await rpc<TokenAccounts>("getTokenAccountsByOwner", [
        address,
        { mint: currency.contract },
        { encoding: "jsonParsed" },
      ]);
      let total = 0n;
      for (const entry of res.value ?? []) {
        const amount = entry.account?.data?.parsed?.info?.tokenAmount?.amount;
        if (amount) total += BigInt(amount);
      }
      return { balance: total };
    }

    const res = await rpc<{ value?: number }>("getBalance", [address]);
    return { balance: BigInt(res?.value ?? 0) };
  },
};
