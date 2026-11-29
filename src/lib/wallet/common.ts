import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { base58 } from "@scure/base";
import { bytesToHex } from "@noble/hashes/utils.js";

const enc = new TextEncoder();

/** Double SHA-256. */
export function sha256d(data: Uint8Array): Uint8Array {
  return sha256(sha256(data));
}

/** Base58Check encode (version byte(s) already included in payload). */
export function base58check(payload: Uint8Array): string {
  const checksum = sha256d(payload).slice(0, 4);
  const full = new Uint8Array(payload.length + 4);
  full.set(payload, 0);
  full.set(checksum, payload.length);
  return base58.encode(full);
}

/** EIP-55 mixed-case checksum for a 20-byte EVM address. */
export function toChecksumAddress(addrHex: string): string {
  const addr = addrHex.replace(/^0x/, "").toLowerCase();
  const hash = bytesToHex(keccak_256(enc.encode(addr)));
  let out = "0x";
  for (let i = 0; i < addr.length; i++) {
    out += parseInt(hash[i], 16) >= 8 ? addr[i].toUpperCase() : addr[i];
  }
  return out;
}