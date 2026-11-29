// Dogecoin adapter — backed by BlockCypher (keyless, rate-limited).
//
//   - tip height:  GET /v1/doge/main                    -> { height }
//   - balance:     GET /v1/doge/main/addrs/{addr}/balance
//                  -> { balance, unconfirmed_balance, final_balance } in koinu
//
// We use `final_balance` (confirmed + unconfirmed) so an incoming payment is
// detected the moment it hits the mempool. Override with DOGE_API_URL.

import type { Currency } from "@/lib/currencies";
import { getJson } from "./http";
import type { BalanceReading, WatcherAdapter } from "./types";

function apiBase(): string {
  return (process.env.DOGE_API_URL?.trim() || "https://api.blockcypher.com/v1/doge/main").replace(
    /\/$/,
    "",
  );
}

type Head = { height?: number };
type AddressBalance = {
  balance?: number;
  unconfirmed_balance?: number;
  final_balance?: number;
};

export const dogeAdapter: WatcherAdapter = {
  supports: (currency) => currency.id === "DOGE" && currency.kind === "coin",

  async getHeight() {
    const head = await getJson<Head>(apiBase(), { retries: 2 });
    return typeof head.height === "number" ? head.height : null;
  },

  async getReading(_currency: Currency, address): Promise<BalanceReading> {
    const data = await getJson<AddressBalance>(`${apiBase()}/addrs/${address}/balance`, {
      retries: 2,
    });
    // BlockCypher reports balances as JSON numbers (koinu). Numbers above
    // 2^53 would already have lost precision in JSON.parse; guard the NaN /
    // non-finite case and truncate to an integer rather than emit a float.
    const raw =
      typeof data.final_balance === "number"
        ? data.final_balance
        : (data.balance ?? 0) + (data.unconfirmed_balance ?? 0);
    if (!Number.isFinite(raw) || raw <= 0) return { balance: 0n };
    return { balance: BigInt(Math.trunc(raw)) };
  },
};
