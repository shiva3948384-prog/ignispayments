import { HDKey } from "@scure/bip32";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { base58, bech32 } from "@scure/base";
import { derivePath } from "ed25519-hd-key";
import { WalletContractV4 } from "@ton/ton";

import type { ChainFamily, Currency } from "@/lib/currencies";
import { getSeed, _resetSeedCache } from "./mnemonic";
import { base58check, toChecksumAddress } from "./common";

export type DerivedAddress = {
  address: string;
  path: string;
  family: ChainFamily;
};

/**
 * Like DerivedAddress but also carries the signing key. Kept separate so the
 * private key never leaks into anything that only needs an address.
 */
export type DerivedKey = DerivedAddress & { privateKey: Uint8Array };

let rootKey: HDKey | null = null;
function root(): HDKey {
  if (!rootKey) rootKey = HDKey.fromMasterSeed(getSeed());
  return rootKey;
}

// UTXO-style coins: purpose / coin type / encoding.
const UTXO: Record<
  string,
  {
    purpose: 44 | 84;
    coinType: number;
    encoding: "bech32" | "p2pkh";
    hrp?: string;
    version?: number;
  }
> = {
  BTC: { purpose: 84, coinType: 0, encoding: "bech32", hrp: "bc" },
  LTC: { purpose: 84, coinType: 2, encoding: "bech32", hrp: "ltc" },
  DOGE: { purpose: 44, coinType: 3, encoding: "p2pkh", version: 0x1e },
  BCH: { purpose: 44, coinType: 145, encoding: "p2pkh", version: 0x00 },
};

const EVM_COIN_TYPE = 60; // shared across all EVM chains

function evmAddress(privKey: Uint8Array): string {
  const pub = secp256k1.getPublicKey(privKey, false); // 65 bytes uncompressed
  const hash = keccak_256(pub.slice(1));
  return toChecksumAddress(bytesToHex(hash.slice(12)));
}

function deriveUtxo(id: string, index: number): DerivedKey {
  const cfg = UTXO[id];
  if (!cfg) throw new Error(`No UTXO config for ${id}`);

  const path = `m/${cfg.purpose}'/${cfg.coinType}'/0'/0/${index}`;
  const node = root().derive(path);
  if (!node.publicKey || !node.privateKey) throw new Error("Failed to derive key");
  const pub = node.publicKey; // compressed 33 bytes
  const hash160 = ripemd160(sha256(pub));

  let address: string;
  if (cfg.encoding === "bech32") {
    address = bech32.encode(cfg.hrp!, [0, ...bech32.toWords(hash160)]);
  } else {
    const payload = new Uint8Array(1 + hash160.length);
    payload[0] = cfg.version!;
    payload.set(hash160, 1);
    address = base58check(payload);
  }

  return { address, path, family: "bitcoin", privateKey: node.privateKey };
}

function deriveTron(index: number): DerivedKey {
  const path = `m/44'/195'/0'/0/${index}`;
  const node = root().derive(path);
  if (!node.privateKey) throw new Error("Failed to derive key");
  const pub = secp256k1.getPublicKey(node.privateKey, false);
  const hash = keccak_256(pub.slice(1)).slice(12); // 20-byte address
  const payload = new Uint8Array(21);
  payload[0] = 0x41; // Tron prefix
  payload.set(hash, 1);
  return { address: base58check(payload), path, family: "tron", privateKey: node.privateKey };
}

function deriveSolana(index: number): DerivedKey {
  const path = `m/44'/501'/${index}'/0'`;
  const seedHex = bytesToHex(getSeed());
  const { key } = derivePath(path, seedHex);
  const privateKey = key as Uint8Array;
  const pub = ed25519.getPublicKey(privateKey);
  return { address: base58.encode(pub), path, family: "solana", privateKey };
}

// TON uses ed25519 (SLIP-0010, all-hardened segments). The account key drives a
// Wallet V4R2 contract; the address is the non-bounceable form of that contract. They are
// deterministic from the seed, so a fresh address is issued per invoice index.
function deriveTon(index: number): DerivedKey {
  const path = `m/44'/607'/0'/0'/${index}'`;
  const seedHex = bytesToHex(getSeed());
  const { key } = derivePath(path, seedHex);
  const privateKey = key as Uint8Array;
  const pub = ed25519.getPublicKey(privateKey);
  const wallet = WalletContractV4.create({ workchain: 0, publicKey: Buffer.from(pub) });
  return {
    address: wallet.address.toString({ bounceable: false }),
    path,
    family: "ton",
    privateKey,
  };
}

/**
 * Derive the deposit address AND signing key for a currency at a given index.
 * The private key never leaves the server.
 */
export function deriveKey(currency: Currency, index: number): DerivedKey {
  if (!Number.isInteger(index) || index < 0) {
    throw new Error("index must be a non-negative integer");
  }

  switch (currency.family) {
    case "bitcoin":
    case "litecoin":
    case "dogecoin": {
      // These three share the UTXO table keyed by currency id.
      return { ...deriveUtxo(currency.id, index), family: currency.family };
    }
    case "evm": {
      const path = `m/44'/${EVM_COIN_TYPE}'/0'/0/${index}`;
      const node = root().derive(path);
      if (!node.privateKey) throw new Error("Failed to derive key");
      return {
        address: evmAddress(node.privateKey),
        path,
        family: "evm",
        privateKey: node.privateKey,
      };
    }
    case "tron":
      return deriveTron(index);
    case "solana":
      return deriveSolana(index);
    case "ton":
      return deriveTon(index);
    default:
      throw new Error(`Unsupported chain family: ${currency.family}`);
  }
}

/**
 * Derive the deposit address for a currency at a given invoice index.
 * Only the public address is returned — private keys never leave this module.
 */
export function deriveAddress(
  currency: Currency,
  index: number,
): DerivedAddress {
  const { address, path, family } = deriveKey(currency, index);
  return { address, path, family };
}

export { root as _rootKey };

/** Test-only: clear the memoised seed/root so a different mnemonic can be used. */
export function _resetWalletCache(): void {
  rootKey = null;
  _resetSeedCache();
}