// Tron adapter — native TRX and TRC-20 tokens (e.g. USDT.TRC20).
//
// TronGrid's HTTP API is usable without a key; if you have one, set
// TRON_API_KEY to lift the rate limits.
//   - tip height:   POST /wallet/getnowblock
//   - TRX balance:  POST /wallet/getaccount
//   - TRC-20:       POST /wallet/triggerconstantcontract "balanceOf(address)"

import { base58 } from "@scure/base";
import { bytesToHex } from "@noble/hashes/utils.js";

import type { Currency } from "@/lib/currencies";
import { postJson } from "./http";
import type { BalanceReading, WatcherAdapter } from "./types";

function apiBase(): string {
  return (process.env.TRON_API_URL?.trim() || "https://api.trongrid.io").replace(/\/$/, "");
}

function headers(): Record<string, string> {
  const h: Record<string, string> = {};
  const key = process.env.TRON_API_KEY?.trim();
  if (key) h["TRON-PRO-API-KEY"] = key;
  return h;
}

/**
 * Convert a Tron base58 address (T...) into its 20-byte hex form, which is
 * what the ABI-encoded `parameter` of balanceOf(address) needs.
 */
export function tronAddressHex(address: string): string {
  try {
    const bytes = base58.decode(address);
    // 21-byte payload (0x41 prefix + 20 bytes) followed by a 4-byte checksum.
    if (bytes.length === 25 && bytes[0] === 0x41) {
      return bytesToHex(bytes.slice(1, 21));
    }
  } catch {
    /* not base58 — fall through to the hex path */
  }
  const clean = address.replace(/^0x/, "").toLowerCase();
  return clean.length === 42 && clean.startsWith("41") ? clean.slice(2) : clean.padStart(40, "0");
}

type NowBlock = { block_header?: { raw_data?: { number?: number } } };
type Account = { balance?: number };
type ConstantCall = { constant_result?: string[]; result?: { message?: string } };

export const tronAdapter: WatcherAdapter = {
  supports: (currency) => currency.family === "tron",

  async getHeight() {
    const res = await postJson<NowBlock>(`${apiBase()}/wallet/getnowblock`, {}, { headers: headers() });
    const height = res?.block_header?.raw_data?.number;
    return typeof height === "number" ? height : null;
  },

  async getReading(currency: Currency, address): Promise<BalanceReading> {
    if (currency.kind === "token" && currency.contract) {
      const parameter = tronAddressHex(address).padStart(64, "0");
      const res = await postJson<ConstantCall>(
        `${apiBase()}/wallet/triggerconstantcontract`,
        {
          owner_address: address,
          contract_address: currency.contract,
          function_selector: "balanceOf(address)",
          parameter,
          visible: true,
        },
        { headers: headers() },
      );
      const hex = res?.constant_result?.[0];
      return { balance: hex ? BigInt(`0x${hex}`) : 0n };
    }

    const res = await postJson<Account>(
      `${apiBase()}/wallet/getaccount`,
      { address, visible: true },
      { headers: headers() },
    );
    // TronGrid returns `balance` as a JSON number (sun); guard non-finite and
    // truncate so we never feed a float into BigInt.
    const raw = res?.balance;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return { balance: 0n };
    return { balance: BigInt(Math.trunc(raw)) };
  },
};
