// Same-chain auto-swap on BSC: BNB -> USDT-BEP20.
//
// BNB deposits are the one non-settlement coin we can convert without a bridge
// — it is already on BSC — so a deposit address can call PancakeSwap's V2
// router directly and send the USDT straight to the gateway's hot wallet. This
// is the cheapest conversion path and the first one we turn on.

import { bytesToHex } from "@noble/hashes/utils.js";

import { evmRpcUrls } from "@/lib/chains";
import { rpcCall } from "@/lib/rpc";
import { broadcastEvm, signLegacyTx } from "@/lib/sweep/evm";
import { decodeUintArray, encodeGetAmountsOut, encodeSwapExactEthForTokens } from "./abi";

export const BSC_NETWORK = "BEP20";
const CHAIN_ID = 56n;

/** PancakeSwap V2 router on BSC. */
export const PANCAKE_ROUTER = "0x10ED43C718714eb63d5aA57B78B54704E256024E";
/** Wrapped BNB — the router's native-coin edge token. */
const WBNB = "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c";
/** USDT-BEP20 (18 decimals) — the settlement token. */
export const USDT_BEP20 = "0x55d398326f99059fF775485246999027B3197955";

/** Swap costs a fixed ~250k gas; leave headroom. */
const SWAP_GAS_LIMIT = 300_000n;
/** Max slippage we accept on the swap, in basis points (2%). */
const SLIPPAGE_BPS = 200n;
/** How long the signed swap stays valid. */
const DEADLINE_SECONDS = 300n;

function rpc<T>(method: string, params: unknown[]): Promise<T> {
  return rpcCall<T>(evmRpcUrls(BSC_NETWORK), method, params);
}

function hex(data: Uint8Array): string {
  return `0x${bytesToHex(data)}`;
}

/** Quote how much USDT-BEP20 `amountInWei` BNB buys right now (0n if no route). */
export async function usdtOutForBnb(amountInWei: bigint): Promise<bigint> {
  if (amountInWei <= 0n) return 0n;
  const data = encodeGetAmountsOut(amountInWei, [WBNB, USDT_BEP20]);
  const res = await rpc<string>("eth_call", [{ to: PANCAKE_ROUTER, data: hex(data) }, "latest"]);
  const amounts = decodeUintArray(res);
  return amounts.length > 0 ? amounts[amounts.length - 1] : 0n;
}

export type BscSwapPlan = {
  from: string;
  to: string;
  raw: string;
  amountInWei: bigint;
  minOutWei: bigint;
  feeWei: bigint;
  nonce: bigint;
  gasPrice: bigint;
  gasLimit: bigint;
};

/**
 * Build (but do not broadcast) a `swapExactETHForTokens` that turns `amountInWei`
 * BNB into USDT-BEP20 delivered straight to `toAddress`. Throws if there is no
 * quote (so we never broadcast an unprotected swap).
 */
export async function planBnbToUsdtSwap(args: {
  fromAddress: string;
  fromPrivateKey: Uint8Array;
  toAddress: string;
  amountInWei: bigint;
}): Promise<BscSwapPlan> {
  if (args.amountInWei <= 0n) throw new Error("Swap amount must be greater than zero");

  const quoted = await usdtOutForBnb(args.amountInWei);
  if (quoted <= 0n) throw new Error("No USDT quote for this BNB amount");
  const minOutWei = (quoted * (10_000n - SLIPPAGE_BPS)) / 10_000n;

  const nonce = BigInt(
    await rpc<string>("eth_getTransactionCount", [args.fromAddress, "pending"]),
  );
  const gasPrice = BigInt(await rpc<string>("eth_gasPrice", []));
  const gasLimit = SWAP_GAS_LIMIT;
  const deadline = BigInt(Math.floor(Date.now() / 1000)) + DEADLINE_SECONDS;

  const data = encodeSwapExactEthForTokens({
    amountOutMin: minOutWei,
    path: [WBNB, USDT_BEP20],
    to: args.toAddress,
    deadline,
  });

  const raw = signLegacyTx(
    {
      chainId: CHAIN_ID,
      nonce,
      gasPrice,
      gasLimit,
      to: PANCAKE_ROUTER,
      value: args.amountInWei,
      data,
    },
    args.fromPrivateKey,
  );

  return {
    from: args.fromAddress,
    to: args.toAddress,
    raw,
    amountInWei: args.amountInWei,
    minOutWei,
    feeWei: gasLimit * gasPrice,
    nonce,
    gasPrice,
    gasLimit,
  };
}

/** Plan and broadcast a BNB -> USDT-BEP20 swap, returning the tx hash. */
export async function swapBnbToUsdt(args: {
  fromAddress: string;
  fromPrivateKey: Uint8Array;
  toAddress: string;
  amountInWei: bigint;
}): Promise<{ txid: string; plan: BscSwapPlan }> {
  const plan = await planBnbToUsdtSwap(args);
  const txid = await broadcastEvm(BSC_NETWORK, plan.raw);
  return { txid, plan };
}
