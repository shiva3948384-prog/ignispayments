// Tron fund sweeping: native TRX and TRC-20 tokens (e.g. USDT.TRC20).
//
// TronGrid builds and broadcasts transactions, but we sign locally with the
// deposit address's derived key — TronGrid never sees a private key.
//
//   build TRX:    POST /wallet/createtransaction      (owner, to, amount)
//   build TRC20:  POST /wallet/triggersmartcontract   (transfer(address,uint256))
//   broadcast:    POST /wallet/broadcasttransaction
//   status:       POST /wallet/gettransactioninfobyid
//
// A Tron signature is 65 bytes: r(32) || s(32) || v(1), where v is the raw
// secp256k1 recovery id (0/1) — verified against live mainnet transactions in
// scripts/sweep-test.ts. The signed digest is sha256(raw_data_hex).

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import type { Currency } from "@/lib/currencies";
import { postJson } from "@/lib/watcher/http";
import { tronAddressHex } from "@/lib/watcher/tron";

function apiBase(): string {
  return (process.env.TRON_API_URL?.trim() || "https://api.trongrid.io").replace(/\/$/, "");
}

function headers(): Record<string, string> {
  const h: Record<string, string> = {};
  const key = process.env.TRON_API_KEY?.trim();
  if (key) h["TRON-PRO-API-KEY"] = key;
  return h;
}

type TronTx = { txID: string; raw_data: unknown; raw_data_hex: string; visible?: boolean };

export type TronPayload = TronTx & { signature: string[] };

/** TRX kept back to pay the transfer's bandwidth fee. */
function feeBufferSun(): bigint {
  const v = Number(process.env.TRON_FEE_BUFFER_SUN);
  return BigInt(Number.isFinite(v) && v > 0 ? Math.trunc(v) : 1_000_000);
}

/** Max TRX (in sun) a token transfer may burn on energy. */
function feeLimitSun(): number {
  const v = Number(process.env.TRON_FEE_LIMIT_SUN);
  return Number.isFinite(v) && v > 0 ? Math.trunc(v) : 30_000_000;
}

/** Sign a Tron raw_data_hex: returns 65 bytes r||s||v (v = recovery id). */
export function signTronRaw(rawDataHex: string, priv: Uint8Array): string {
  const digest = sha256(hexToBytes(rawDataHex));
  const sig = secp256k1.sign(digest, priv, {
    prehash: false,
    format: "recovered",
  }) as Uint8Array;
  // [recovery | r | s] -> r || s || recovery
  const rs = bytesToHex(sig.slice(1));
  const v = bytesToHex(sig.slice(0, 1));
  return rs + v;
}

export type TronSweepPlan = {
  payload: TronPayload;
  /** Amount moved, in base units of the swept currency. */
  amount: bigint;
  /** Estimated fee in sun. */
  feeSun: bigint;
};

export async function planTronSweep(args: {
  currency: Currency;
  fromAddress: string;
  fromPrivateKey: Uint8Array;
  toAddress: string;
}): Promise<TronSweepPlan> {
  const { currency, fromAddress, fromPrivateKey, toAddress } = args;

  let tx: TronTx | undefined;
  let amount: bigint;
  let feeSun: bigint;

  if (currency.kind === "token") {
    if (!currency.contract) throw new Error("Token sweep requires a contract address");
    const balance = await tokenBalance(fromAddress, currency.contract);
    if (balance <= 0n) throw new Error("No token balance to sweep");
    const parameter =
      tronAddressHex(toAddress).padStart(64, "0") +
      balance.toString(16).padStart(64, "0");

    const res = await postJson<{
      result?: { result?: boolean; message?: string };
      transaction?: TronTx;
    }>(
      `${apiBase()}/wallet/triggersmartcontract`,
      {
        owner_address: fromAddress,
        contract_address: currency.contract,
        function_selector: "transfer(address,uint256)",
        parameter,
        fee_limit: feeLimitSun(),
        call_value: 0,
        visible: true,
      },
      { headers: headers() },
    );
    if (res.result && res.result.result === false) {
      throw new Error(`Tron build failed: ${decodeTronMessage(res.result.message)}`);
    }
    tx = res.transaction;
    amount = balance;
    feeSun = BigInt(feeLimitSun());
  } else {
    const balance = await nativeBalance(fromAddress);
    const buffer = feeBufferSun();
    if (balance <= buffer) throw new Error("Balance too small to cover the sweep fee");
    amount = balance - buffer;
    const res = await postJson<{ transaction?: TronTx }>(
      `${apiBase()}/wallet/createtransaction`,
      { owner_address: fromAddress, to_address: toAddress, amount: Number(amount), visible: true },
      { headers: headers() },
    );
    tx = res.transaction;
    feeSun = buffer;
  }

  if (!tx?.raw_data_hex || !tx.txID) throw new Error("TronGrid did not return a transaction");
  const payload: TronPayload = { ...tx, signature: [signTronRaw(tx.raw_data_hex, fromPrivateKey)] };
  return { payload, amount, feeSun };
}

export async function broadcastTron(payload: TronPayload): Promise<string> {
  const res = await postJson<{ result?: boolean; txid?: string; code?: string; message?: string }>(
    `${apiBase()}/wallet/broadcasttransaction`,
    payload,
    { headers: headers() },
  );
  if (res.result !== true) {
    throw new Error(`Tron broadcast failed: ${decodeTronMessage(res.message) || res.code || "unknown"}`);
  }
  return res.txid ?? payload.txID;
}

/** Returns true if confirmed, false if failed, null while still pending. */
export async function tronConfirmed(txid: string): Promise<boolean | null> {
  try {
    const res = await postJson<{
      id?: string;
      blockNumber?: number;
      receipt?: { result?: string };
    }>(`${apiBase()}/wallet/gettransactioninfobyid`, { value: txid }, { headers: headers() });
    if (!res.blockNumber) return null;
    const result = res.receipt?.result;
    if (result && result !== "SUCCESS") return false;
    return true;
  } catch {
    return null;
  }
}

async function nativeBalance(address: string): Promise<bigint> {
  const res = await postJson<{ balance?: number }>(
    `${apiBase()}/wallet/getaccount`,
    { address, visible: true },
    { headers: headers() },
  );
  const raw = res.balance;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? BigInt(Math.trunc(raw)) : 0n;
}

async function tokenBalance(address: string, contract: string): Promise<bigint> {
  const res = await postJson<{ constant_result?: string[] }>(
    `${apiBase()}/wallet/triggerconstantcontract`,
    {
      owner_address: address,
      contract_address: contract,
      function_selector: "balanceOf(address)",
      parameter: tronAddressHex(address).padStart(64, "0"),
      visible: true,
    },
    { headers: headers() },
  );
  const hex = res.constant_result?.[0];
  return hex ? BigInt(`0x${hex}`) : 0n;
}

/** TronGrid returns error messages as hex-encoded UTF-8. */
function decodeTronMessage(message: string | undefined): string {
  if (!message) return "";
  if (!/^[0-9a-fA-F]+$/.test(message)) return message;
  try {
    return Buffer.from(message, "hex").toString("utf8");
  } catch {
    return message;
  }
}
