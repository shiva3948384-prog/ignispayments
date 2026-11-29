// Minimal RLP encoder (Ethereum), enough to serialise legacy / EIP-155
// transactions. Spec: https://ethereum.org/en/developers/docs/data-structures-and-encoding/rlp
//
//   * Uint8Array            -> byte string
//   * number | bigint       -> minimal big-endian integer
//   * array                 -> list
//
// Integers are encoded minimally (no leading zero bytes; 0 -> empty string),
// which is exactly what transaction fields require.

import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

export type RlpInput = Uint8Array | number | bigint | RlpInput[];

/** Minimal big-endian bytes for an unsigned integer. */
export function toMinimalBytes(value: number | bigint): Uint8Array {
  let n = typeof value === "bigint" ? value : BigInt(value);
  if (n < 0n) throw new Error("RLP: negative integer");
  if (n === 0n) return new Uint8Array(0);
  let hex = n.toString(16);
  if (hex.length % 2 === 1) hex = "0" + hex;
  return hexToBytes(hex);
}

function encodeLength(length: number, offset: number): Uint8Array {
  if (length < 56) return Uint8Array.of(offset + length);
  const lenBytes = toMinimalBytes(length);
  return concatBytes(Uint8Array.of(offset + 55 + lenBytes.length), lenBytes);
}

function encodeBytes(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 1 && bytes[0] < 0x80) return bytes;
  return concatBytes(encodeLength(bytes.length, 0x80), bytes);
}

export function rlpEncode(item: RlpInput): Uint8Array {
  if (item instanceof Uint8Array) return encodeBytes(item);
  if (typeof item === "bigint" || typeof item === "number") {
    return encodeBytes(toMinimalBytes(item));
  }
  if (Array.isArray(item)) {
    const payload = concatBytes(...item.map(rlpEncode));
    return concatBytes(encodeLength(payload.length, 0xc0), payload);
  }
  throw new Error("RLP: unsupported input type");
}

/** Strip leading zero bytes (used for the r / s signature scalars). */
export function stripLeadingZeros(bytes: Uint8Array): Uint8Array {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  if (i === 0) return bytes;
  return bytes.slice(i);
}

export { concatBytes, bytesToHex, hexToBytes };
