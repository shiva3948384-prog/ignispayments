// TON fund sweeping: native Toncoin.
//
// TON deposit addresses are Wallet V4R2 contracts derived from the master seed.
// We build and sign the transfer locally (via @ton/ton) and only use TonCenter
// to read the wallet's seqno/balance and to broadcast the finished BOC — a
// private key never leaves this process.
//
//   seqno/balance:  GET  /getWalletInformation?address=...
//   broadcast:      POST /sendBocReturnHash   { boc }
//   confirm:        GET  /getTransactions?address=...   (look for the outgoing msg)
//
// Fee handling: native sweeps leave `TON_FEE_BUFFER_NANO` behind so the wallet
// contract can still pay for its own outgoing message.

import {
  Address,
  beginCell,
  internal,
  SendMode,
  type Cell,
  type MessageRelaxed,
} from "@ton/core";
import { keyPairFromSeed } from "@ton/crypto";
import { WalletContractV4 } from "@ton/ton";

import type { Currency } from "@/lib/currencies";
import { getJson, postJson, type FetchOptions } from "@/lib/watcher/http";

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

/** NanoTON kept back to pay the outgoing transfer's fees. */
function feeBufferNano(): bigint {
  const v = Number(process.env.TON_FEE_BUFFER_NANO);
  return BigInt(Number.isFinite(v) && v > 0 ? Math.trunc(v) : 10_000_000);
}

/**
 * Turn a 32-byte ed25519 seed into the 64-byte secret key Wallet V4 expects
 * (seed || publicKey). `@ton/crypto` derives the public key the same way the
 * wallet engine does, so the resulting contract address matches `deriveKey`.
 */
export function tonKeyPair(seed: Uint8Array): { secretKey: Buffer; publicKey: Buffer } {
  const kp = keyPairFromSeed(Buffer.from(seed));
  return { secretKey: kp.secretKey, publicKey: kp.publicKey };
}

/** The Wallet V4R2 contract for a given public key. */
export function tonWallet(publicKey: Buffer): WalletContractV4 {
  return WalletContractV4.create({ workchain: 0, publicKey });
}

/**
 * Build (but do not broadcast) a signed transfer that moves `amount` nanoTON
 * from the wallet to `toAddress`. Pure / offline so it can be unit-tested.
 */
export function buildTonTransfer(args: {
  seed: Uint8Array;
  seqno: number;
  toAddress: string;
  amount: bigint;
  validUntil?: number;
  /** Defaults to PAY_GAS_SEPARATELY | IGNORE_ERRORS. */
  sendMode?: number;
}): Cell {
  const { secretKey, publicKey } = tonKeyPair(args.seed);
  const wallet = tonWallet(publicKey);

  const message: MessageRelaxed = internal({
    to: Address.parse(args.toAddress),
    value: args.amount,
    bounce: false,
    body: beginCell().endCell(),
  });

  const sendMode = args.sendMode ?? SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS;

  return wallet.createTransfer({
    seqno: args.seqno,
    secretKey,
    messages: [message],
    sendMode,
    timeout: args.validUntil,
  }) as Cell;
}

export type TonSweepPlan = {
  /** Base64 BOC of the signed external message. */
  boc: string;
  /** From / to, normalized to raw (0:...) form. */
  fromRaw: string;
  /** Amount moved, in nanoTON. */
  amount: bigint;
  /** Fee buffer left behind, in nanoTON. */
  feeNano: bigint;
};

type WalletInformation = {
  ok?: boolean;
  result?: { balance?: string; seqno?: number };
  error?: string;
};

export async function planTonSweep(args: {
  currency: Currency;
  fromPrivateKey: Uint8Array;
  fromAddress: string;
  toAddress: string;
  /** Test hook: bypass the network balance lookup. */
  balanceOverride?: bigint;
}): Promise<TonSweepPlan> {
  if (args.currency.kind !== "coin") {
    throw new Error("Only native Toncoin sweeping is supported.");
  }

  const fromRaw = Address.parse(args.fromAddress).toRawString();
  const info = await getJson<WalletInformation>(
    `${apiBase()}/getWalletInformation?address=${encodeURIComponent(fromRaw)}`,
    options(),
  );
  if (info.ok === false) throw new Error(`TonCenter: ${info.error ?? "wallet lookup failed"}`);

  const balance = args.balanceOverride ?? BigInt(info.result?.balance ?? 0);
  const seqno = info.result?.seqno ?? 0;
  const buffer = feeBufferNano();
  const amount = balance - buffer;
  if (amount <= 0n) throw new Error("Balance too small to cover the sweep fee");

  const cell = buildTonTransfer({
    seed: args.fromPrivateKey,
    seqno,
    toAddress: args.toAddress,
    amount,
  });

  return {
    boc: cell.toBoc({ idx: false }).toString("base64"),
    fromRaw,
    amount,
    feeNano: buffer,
  };
}

type SendBocResult = {
  ok?: boolean;
  error?: string;
  code?: number;
  result?: { hash?: string };
};

export async function broadcastTon(boc: string): Promise<string> {
  const res = await postJson<SendBocResult>(
    `${apiBase()}/sendBocReturnHash`,
    { boc },
    options(),
  );
  if (res.ok === false) throw new Error(`TON broadcast failed: ${res.error ?? "unknown error"}`);
  return res.result?.hash ?? "";
}

type RawTransaction = {
  out_msgs?: Array<{ destination?: string; value?: string }>;
};

/**
 * Returns true once TonCenter shows an outgoing message to the destination,
 * null while it is still missing.
 */
export async function tonConfirmed(args: {
  fromAddress: string;
  toAddress: string;
}): Promise<boolean | null> {
  let fromRaw: string;
  let toRaw: string;
  try {
    fromRaw = Address.parse(args.fromAddress).toRawString();
    toRaw = Address.parse(args.toAddress).toRawString();
  } catch {
    return null;
  }

  try {
    const data = await getJson<{ ok?: boolean; result?: RawTransaction[] }>(
      `${apiBase()}/getTransactions?address=${encodeURIComponent(fromRaw)}&limit=20`,
      options(),
    );
    for (const tx of data.result ?? []) {
      for (const msg of tx.out_msgs ?? []) {
        if (!msg.destination) continue;
        try {
          if (Address.parse(msg.destination).toRawString() === toRaw) return true;
        } catch {
          /* skip malformed destination */
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}
