// TON adapter — native Toncoin, backed by TonCenter's HTTP API.
//
//   - tip height:  GET /getMasterchainInfo            -> result.last.seqno
//   - balance:     GET /getAddressInformation?address -> result.balance (nanoTON)
//
// The public endpoint is rate-limited; each call retries on 429/5xx. Set
// TONCENTER_API_KEY for a higher quota and TONCENTER_API_URL to self-host.

import type { Currency } from "@/lib/currencies";
import { getJson, type FetchOptions } from "./http";
import type { BalanceReading, WatcherAdapter } from "./types";

function apiBase(): string {
  return (process.env.TONCENTER_API_URL?.trim() || "https://toncenter.com/api/v2").replace(
    /\/$/,
    "",
  );
}

function options(): FetchOptions {
  const key = process.env.TONCENTER_API_KEY?.trim();
  return { retries: 3, retryDelayMs: 900, headers: key ? { "X-API-Key": key } : {} };
}

type MasterchainInfo = { result?: { last?: { seqno?: number } } };
type AddressInformation = { result?: { balance?: string } };

export const tonAdapter: WatcherAdapter = {
  supports: (currency) => currency.family === "ton",

  async getHeight() {
    const data = await getJson<MasterchainInfo>(`${apiBase()}/getMasterchainInfo`, options());
    const seqno = data.result?.last?.seqno;
    return typeof seqno === "number" ? seqno : null;
  },

  async getReading(_currency: Currency, address): Promise<BalanceReading> {
    const data = await getJson<AddressInformation>(
      `${apiBase()}/getAddressInformation?address=${encodeURIComponent(address)}`,
      options(),
    );
    const balance = data.result?.balance;
    return { balance: balance ? BigInt(balance) : 0n };
  },
};
