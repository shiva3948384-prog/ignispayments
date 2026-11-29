// EVM fund sweeping: build, sign and broadcast native-coin and ERC-20/BEP-20
// transfers from a deposit address to the merchant's sweep destination.
//
// We emit EIP-155 "legacy" (type-0) transactions — every EVM network we support
// still accepts them, and they keep the signing path small and auditable. The
// signature is verified against the canonical EIP-155 test vector in
// scripts/sweep-test.ts.

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import { evmChainId, evmRpcUrls } from "@/lib/chains";
import { rpcCall } from "@/lib/rpc";
import { concatBytes, rlpEncode, stripLeadingZeros } from "@/lib/wallet/rlp";

const TOKEN_TRANSFER_SELECTOR = "a9059cbb"; // transfer(address,uint256)

export type EvmTxRequest = {
  chainId: bigint;
  nonce: bigint;
  gasPrice: bigint;
  gasLimit: bigint;
  to: string;
  value: bigint;
  data: Uint8Array;
};

function addressBytes(addr: string): Uint8Array {
  const hex = addr.replace(/^0x/, "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(hex)) throw new Error(`Invalid EVM address: ${addr}`);
  return hexToBytes(hex);
}

function uintWord(value: bigint): Uint8Array {
  if (value < 0n) throw new Error("uint256 cannot be negative");
  const out = new Uint8Array(32);
  let n = value;
  for (let i = 31; i >= 0 && n > 0n; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

/** ABI encode `transfer(address,uint256)` for an ERC-20/BEP-20 token. */
export function encodeTokenTransfer(to: string, amount: bigint): Uint8Array {
  const addressWord = new Uint8Array(32);
  addressWord.set(addressBytes(to), 12); // left-pad the 20-byte address
  return concatBytes(hexToBytes(TOKEN_TRANSFER_SELECTOR), addressWord, uintWord(amount));
}

/** Encode and sign a legacy (type-0) EIP-155 transaction; returns raw hex. */
export function signLegacyTx(tx: EvmTxRequest, privKey: Uint8Array): string {
  const base = [
    tx.nonce,
    tx.gasPrice,
    tx.gasLimit,
    addressBytes(tx.to),
    tx.value,
    tx.data,
  ] as const;

  const signingPayload = rlpEncode([...base, tx.chainId, 0n, 0n]);
  const digest = keccak_256(signingPayload);
  const sig = secp256k1.sign(digest, privKey, {
    prehash: false,
    format: "recovered",
  }) as Uint8Array;

  const recovery = BigInt(sig[0]);
  const r = stripLeadingZeros(sig.slice(1, 33));
  const s = stripLeadingZeros(sig.slice(33, 65));
  const v = recovery + 35n + tx.chainId * 2n;

  const raw = rlpEncode([...base, v, r, s]);
  return `0x${bytesToHex(raw)}`;
}

const NATIVE_GAS_LIMIT = 21_000n;
const TOKEN_GAS_LIMIT = 65_000n;

export type EvmSweepPlan = {
  networkCode: string;
  chainId: number;
  from: string;
  to: string;
  /** Raw signed transaction, ready for eth_sendRawTransaction. */
  raw: string;
  /** Value moved in the swept currency's base units. */
  movedAmount: bigint;
  /** Network fee (gasLimit * gasPrice) in wei. */
  feeWei: bigint;
  nonce: bigint;
  gasPrice: bigint;
  gasLimit: bigint;
  tokenContract: string | null;
};

export type EvmSweepArgs = {
  networkCode: string;
  fromAddress: string;
  fromPrivateKey: Uint8Array;
  toAddress: string;
  kind: "coin" | "token";
  contract?: string;
};

/**
 * Build (but do not broadcast) a sweep transaction. For native coins we leave
 * exactly `gasLimit * gasPrice` behind to pay for the transfer; for tokens the
 * destination is the token contract and the full balance is moved (the address
 * must already hold native gas).
 */
export async function planEvmSweep(args: EvmSweepArgs): Promise<EvmSweepPlan> {
  const chainId = evmChainId(args.networkCode);
  const urls = evmRpcUrls(args.networkCode);
  if (chainId == null || urls.length === 0) {
    throw new Error(`No EVM configuration for network ${args.networkCode}`);
  }

  const from = args.fromAddress;
  const nonceHex = await rpcCall<string>(urls, "eth_getTransactionCount", [from, "pending"]);
  const gasPriceHex = await rpcCall<string>(urls, "eth_gasPrice", []);
  const nonce = BigInt(nonceHex);
  const gasPrice = BigInt(gasPriceHex);

  let to: string;
  let value: bigint;
  let movedAmount: bigint;
  let data: Uint8Array;
  let gasLimit: bigint;
  let tokenContract: string | null = null;

  if (args.kind === "token") {
    if (!args.contract) throw new Error("Token sweep requires a contract address");
    const balanceHex = await rpcCall<string>(urls, "eth_call", [
      {
        to: args.contract,
        data: `0x70a08231${from.replace(/^0x/, "").toLowerCase().padStart(64, "0")}`,
      },
      "latest",
    ]);
    const balance = balanceHex && balanceHex !== "0x" ? BigInt(balanceHex) : 0n;
    if (balance <= 0n) throw new Error("No token balance to sweep");
    to = args.contract;
    value = 0n;
    movedAmount = balance;
    data = encodeTokenTransfer(args.toAddress, balance);
    gasLimit = TOKEN_GAS_LIMIT;
    tokenContract = args.contract;
  } else {
    const balanceHex = await rpcCall<string>(urls, "eth_getBalance", [from, "latest"]);
    const balance = balanceHex ? BigInt(balanceHex) : 0n;
    gasLimit = NATIVE_GAS_LIMIT;
    const fee = gasLimit * gasPrice;
    if (balance <= fee) throw new Error("Balance too small to cover sweep gas");
    to = args.toAddress;
    value = balance - fee;
    movedAmount = value;
    data = new Uint8Array(0);
  }

  const raw = signLegacyTx(
    {
      chainId: BigInt(chainId),
      nonce,
      gasPrice,
      gasLimit,
      to,
      value,
      data,
    },
    args.fromPrivateKey,
  );

  return {
    networkCode: args.networkCode,
    chainId,
    from,
    to,
    raw,
    movedAmount,
    feeWei: gasLimit * gasPrice,
    nonce,
    gasPrice,
    gasLimit,
    tokenContract,
  };
}

export type EvmTransferPlan = {
  networkCode: string;
  chainId: number;
  from: string;
  to: string;
  raw: string;
  /** Amount moved, in the currency's base units. */
  amount: bigint;
  /** Network fee (gasLimit * gasPrice) in wei. */
  feeWei: bigint;
  nonce: bigint;
  gasPrice: bigint;
  gasLimit: bigint;
  tokenContract: string | null;
};

/**
 * Build (but do not broadcast) a transfer of a SPECIFIC amount — native coin or
 * ERC-20/BEP-20 token. Unlike `planEvmSweep` (which drains a whole balance)
 * this is used for hot-wallet payouts, where the amount is fixed by the ledger.
 */
export async function planEvmTransfer(args: {
  networkCode: string;
  fromAddress: string;
  fromPrivateKey: Uint8Array;
  toAddress: string;
  kind: "coin" | "token";
  contract?: string;
  amount: bigint;
}): Promise<EvmTransferPlan> {
  const chainId = evmChainId(args.networkCode);
  const urls = evmRpcUrls(args.networkCode);
  if (chainId == null || urls.length === 0) {
    throw new Error(`No EVM configuration for network ${args.networkCode}`);
  }
  if (args.amount <= 0n) throw new Error("Transfer amount must be greater than zero");

  const nonceHex = await rpcCall<string>(urls, "eth_getTransactionCount", [
    args.fromAddress,
    "pending",
  ]);
  const gasPriceHex = await rpcCall<string>(urls, "eth_gasPrice", []);
  const nonce = BigInt(nonceHex);
  const gasPrice = BigInt(gasPriceHex);

  let to: string;
  let value: bigint;
  let data: Uint8Array;
  let gasLimit: bigint;
  let tokenContract: string | null = null;

  if (args.kind === "token") {
    if (!args.contract) throw new Error("Token transfer requires a contract address");
    to = args.contract;
    value = 0n;
    data = encodeTokenTransfer(args.toAddress, args.amount);
    gasLimit = TOKEN_GAS_LIMIT;
    tokenContract = args.contract;
  } else {
    to = args.toAddress;
    value = args.amount;
    data = new Uint8Array(0);
    gasLimit = NATIVE_GAS_LIMIT;
  }

  const raw = signLegacyTx(
    { chainId: BigInt(chainId), nonce, gasPrice, gasLimit, to, value, data },
    args.fromPrivateKey,
  );

  return {
    networkCode: args.networkCode,
    chainId,
    from: args.fromAddress,
    to,
    raw,
    amount: args.amount,
    feeWei: gasLimit * gasPrice,
    nonce,
    gasPrice,
    gasLimit,
    tokenContract,
  };
}

/** Broadcast a signed raw transaction; returns the tx hash. */
export async function broadcastEvm(networkCode: string, raw: string): Promise<string> {
  const urls = evmRpcUrls(networkCode);
  if (urls.length === 0) throw new Error(`No EVM configuration for network ${networkCode}`);
  return rpcCall<string>(urls, "eth_sendRawTransaction", [raw]);
}

export type EvmReceipt = { status: number; blockNumber: number | null } | null;

/** Fetch a transaction receipt, or null while it is still pending/unknown. */
export async function evmReceipt(networkCode: string, txid: string): Promise<EvmReceipt> {
  const urls = evmRpcUrls(networkCode);
  if (urls.length === 0) throw new Error(`No EVM configuration for network ${networkCode}`);
  const res = await rpcCall<{ status?: string; blockNumber?: string } | null>(
    urls,
    "eth_getTransactionReceipt",
    [txid],
  );
  if (!res) return null;
  const status = res.status === "0x1" ? 1 : 0;
  const blockNumber = res.blockNumber ? Number.parseInt(res.blockNumber, 16) : null;
  return { status, blockNumber };
}
