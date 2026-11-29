// Tiny ABI encoder for the few contract calls the gateway makes itself
// (PancakeSwap swaps, ERC-20/BEP-20 transfers). It deliberately supports only
// the ABI types we need — uint256, address, address[] — and throws on anything
// else, so a mistake is loud instead of silently malformed.

import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** 4-byte selector for a canonical function signature, e.g. "transfer(address,uint256)". */
export function functionSelector(signature: string): Uint8Array {
  return keccak_256(utf8ToBytes(signature)).slice(0, 4);
}

/** ABI-encode an unsigned 256-bit integer as one 32-byte word. */
export function uintWord(value: bigint): Uint8Array {
  if (value < 0n) throw new Error("uint256 cannot be negative");
  const out = new Uint8Array(32);
  let n = value;
  for (let i = 31; i >= 0 && n > 0n; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

/** ABI-encode an address as one 32-byte word (left-padded). */
export function addressWord(addr: string): Uint8Array {
  const hex = addr.replace(/^0x/, "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(hex)) throw new Error(`Invalid EVM address: ${addr}`);
  const out = new Uint8Array(32);
  out.set(hexToBytes(hex), 12);
  return out;
}

/**
 * Encode `swapExactETHForTokens(uint256 amountOutMin, address[] path,
 * address to, uint256 deadline)` — the PancakeSwap/Uniswap-V2 call that swaps
 * native ETH/BNB for a token.
 *
 * ABI layout (all words 32 bytes):
 *   [0] amountOutMin
 *   [1] offset to `path` data (= 0x80)
 *   [2] to
 *   [3] deadline
 *   [4] path.length
 *   [5..] path addresses
 */
export function encodeSwapExactEthForTokens(args: {
  amountOutMin: bigint;
  path: string[];
  to: string;
  deadline: bigint;
}): Uint8Array {
  if (args.path.length < 2) throw new Error("swap path needs at least two tokens");
  const selector = functionSelector(
    "swapExactETHForTokens(uint256,address[],address,uint256)",
  );
  const pathData = concatBytes(
    uintWord(BigInt(args.path.length)),
    ...args.path.map(addressWord),
  );
  return concatBytes(
    selector,
    uintWord(args.amountOutMin),
    uintWord(32n * 4n), // offset to the dynamic array
    addressWord(args.to),
    uintWord(args.deadline),
    pathData,
  );
}

/** Encode `getAmountsOut(uint256 amountIn, address[] path)` (view). */
export function encodeGetAmountsOut(amountIn: bigint, path: string[]): Uint8Array {
  if (path.length < 2) throw new Error("path needs at least two tokens");
  const selector = functionSelector("getAmountsOut(uint256,address[])");
  const pathData = concatBytes(uintWord(BigInt(path.length)), ...path.map(addressWord));
  return concatBytes(selector, uintWord(amountIn), uintWord(32n * 2n), pathData);
}

/** Encode `transfer(address to, uint256 amount)` for an ERC-20/BEP-20 token. */
export function encodeErc20Transfer(to: string, amount: bigint): Uint8Array {
  const selector = functionSelector("transfer(address,uint256)");
  return concatBytes(selector, addressWord(to), uintWord(amount));
}

/** Decode a single uint256 from a hex return value (e.g. a token balance). */
export function decodeUint(hex: string | null | undefined): bigint {
  if (!hex || hex === "0x") return 0n;
  return BigInt(hex);
}

/** Decode a `uint256[]` return value (e.g. `getAmountsOut`); last = output amount. */
export function decodeUintArray(hex: string | null | undefined): bigint[] {
  if (!hex || hex === "0x") return [];
  const body = hexToBytes((hex.startsWith("0x") ? hex : `0x${hex}`).slice(2));
  if (body.length < 64) return [];
  // First word is the offset to the array data.
  const offset = Number(BigInt(`0x${bytesToHex(body.slice(0, 32))}`));
  if (offset + 32 > body.length) return [];
  const len = Number(BigInt(`0x${bytesToHex(body.slice(offset, offset + 32))}`));
  const out: bigint[] = [];
  for (let i = 0; i < len; i++) {
    const start = offset + 32 + i * 32;
    if (start + 32 > body.length) break;
    out.push(BigInt(`0x${bytesToHex(body.slice(start, start + 32))}`));
  }
  return out;
}
