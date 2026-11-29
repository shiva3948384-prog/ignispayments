// Bitcoin / Litecoin adapter (UTXO chains with an Esplora-style HTTP API).
//
//   - tip height:    GET /blocks/tip/height
//   - balance:       GET /address/{addr}          (chain + mempool stats)
//   - paying tx:     GET /address/{addr}/txs      (best effort)
//
// Defaults are mempool.space (BTC) and litecoinspace.org (LTC); override with
// BTC_API_URL / LTC_API_URL. Bitcoin Cash and Dogecoin have their own adapters
// (bch.ts / doge.ts).

import type { Currency } from "@/lib/currencies";
import { getJson, getText } from "./http";
import type { BalanceReading, WatcherAdapter } from "./types";

const DEFAULT_APIS: Record<string, string> = {
  BTC: "https://mempool.space/api",
  LTC: "https://litecoinspace.org/api",
};

const ENV_BY_ID: Record<string, string> = {
  BTC: "BTC_API_URL",
  LTC: "LTC_API_URL",
};

function apiBase(currency: Currency): string {
  const envName = ENV_BY_ID[currency.id];
  const override = envName ? process.env[envName]?.trim() : undefined;
  return (override || DEFAULT_APIS[currency.id] || "").replace(/\/$/, "");
}

type AddressStats = {
  chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number };
  mempool_stats?: { funded_txo_sum?: number; spent_txo_sum?: number };
};

type EsploraTx = {
  txid: string;
  status?: { confirmed?: boolean; block_height?: number };
  vout?: Array<{ scriptpubkey_address?: string; value?: number }>;
};

export const bitcoinAdapter: WatcherAdapter = {
  supports: (currency) =>
    (currency.family === "bitcoin" || currency.family === "litecoin") &&
    currency.kind === "coin" &&
    apiBase(currency).length > 0,

  async getHeight(currency) {
    const txt = await getText(`${apiBase(currency)}/blocks/tip/height`);
    const height = Number.parseInt(txt, 10);
    return Number.isFinite(height) ? height : null;
  },

  async getReading(currency, address): Promise<BalanceReading> {
    const stats = await getJson<AddressStats>(`${apiBase(currency)}/address/${address}`);
    const confirmed =
      BigInt(stats.chain_stats?.funded_txo_sum ?? 0) -
      BigInt(stats.chain_stats?.spent_txo_sum ?? 0);
    const pending =
      BigInt(stats.mempool_stats?.funded_txo_sum ?? 0) -
      BigInt(stats.mempool_stats?.spent_txo_sum ?? 0);
    const balance = confirmed + pending;

    if (balance <= 0n) return { balance: 0n, txid: null, txHeight: null };

    // History is best-effort: a failure here must not fail the balance read.
    let txid: string | null = null;
    let txHeight: number | null = null;
    try {
      const txs = await getJson<EsploraTx[]>(`${apiBase(currency)}/address/${address}/txs`);
      const incoming = txs.find((tx) =>
        tx.vout?.some((o) => o.scriptpubkey_address === address && (o.value ?? 0) > 0),
      );
      if (incoming) {
        txid = incoming.txid;
        if (incoming.status?.confirmed && typeof incoming.status.block_height === "number") {
          txHeight = incoming.status.block_height;
        }
      }
    } catch {
      /* ignore — balance is what matters */
    }

    return { balance, txid, txHeight };
  },
};
