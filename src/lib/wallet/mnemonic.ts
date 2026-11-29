import { mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

/**
 * The master mnemonic lives ONLY in the server environment (WALLET_MNEMONIC).
 * It is never written to the database and never sent to clients.
 * Every deposit address is derived from this one seed.
 */
export function getMnemonic(): string {
  const m = process.env.WALLET_MNEMONIC?.trim();
  if (!m) {
    throw new Error(
      "WALLET_MNEMONIC is not set. Add your 12/24-word BIP39 mnemonic to .env.",
    );
  }
  if (!validateMnemonic(m, wordlist)) {
    throw new Error("WALLET_MNEMONIC is not a valid BIP39 mnemonic.");
  }
  return m;
}

let cachedSeed: Uint8Array | null = null;

/** Memoised BIP39 seed (PBKDF2 is expensive, so compute once per process). */
export function getSeed(): Uint8Array {
  if (!cachedSeed) cachedSeed = mnemonicToSeedSync(getMnemonic());
  return cachedSeed;
}

/** Test-only: forget the cached seed. */
export function _resetSeedCache(): void {
  cachedSeed = null;
}