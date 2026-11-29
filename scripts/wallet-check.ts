import fs from "node:fs";
import path from "node:path";
import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

// ---- load .env (Next does this automatically; a bare script must do it) ----
const envPath = path.resolve(process.cwd(), ".env");
const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
for (const line of raw.split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (!m) continue;
  let v = m[2].trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  process.env[m[1]] = v;
}

// ---- ensure a master mnemonic exists ----
if (!process.env.WALLET_MNEMONIC) {
  const mnemonic = generateMnemonic(wordlist, 256); // 24 words
  fs.appendFileSync(
    envPath,
    `\n# --- Master wallet seed (KEEP SECRET — back this up!) ---\nWALLET_MNEMONIC="${mnemonic}"\nNETWORK="mainnet"\n`,
  );
  process.env.WALLET_MNEMONIC = mnemonic;
  console.log("✓ Generated a new 24-word mnemonic and wrote it to .env\n");
}

const REAL_MN = process.env.WALLET_MNEMONIC!;
if (!validateMnemonic(REAL_MN, wordlist)) {
  console.error("✗ WALLET_MNEMONIC in .env is not valid BIP39. Aborting.");
  process.exit(1);
}

async function main() {
  const { deriveAddress, _resetWalletCache } = await import(
    "../src/lib/wallet/index.ts"
  );
  const { CURRENCIES, findCurrency } = await import("../src/lib/currencies.ts");

  // ---- 1) verify against known BIP39/BIP44 test vectors ----
  const TEST_MN =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  process.env.WALLET_MNEMONIC = TEST_MN;
  _resetWalletCache();

  const EXPECT = {
    ETH: "0x9858effd232b4033e47d90003d41ec34ecaeda94",
    BTC: "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu",
  };

  let vectorsOk = true;
  for (const [id, expected] of Object.entries(EXPECT)) {
    const got = deriveAddress(findCurrency(id)!, 0).address.toLowerCase();
    const ok = got === expected.toLowerCase();
    console.log(`${ok ? "✓" : "✗"} ${id} vector  ${got}`);
    if (!ok) vectorsOk = false;
  }
  console.log(
    vectorsOk
      ? "\n✓ Known test vectors match — derivation engine is correct.\n"
      : "\n✗ VECTOR MISMATCH — do not use.\n",
  );

  // ---- 2) derive real deposit addresses from your .env seed ----
  process.env.WALLET_MNEMONIC = REAL_MN;
  _resetWalletCache();

  console.log("Your deposit addresses (index #0):");
  console.log("-".repeat(78));
  for (const c of CURRENCIES) {
    try {
      const d = deriveAddress(c, 0);
      console.log(`${c.id.padEnd(14)} ${d.address.padEnd(46)} ${d.path}`);
    } catch (e) {
      console.log(`${c.id.padEnd(14)} ⚠ ${(e as Error).message}`);
    }
  }
  console.log("-".repeat(78));

  // ---- 3) uniqueness across the first few invoices ----
  let uniqueOk = true;
  for (const c of CURRENCIES) {
    if (c.family === "ton") continue;
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const a = deriveAddress(c, i).address;
      if (seen.has(a)) uniqueOk = false;
      seen.add(a);
    }
  }
  console.log(
    uniqueOk
      ? "✓ First 5 invoice addresses are unique for every chain."
      : "✗ Duplicate addresses detected!",
  );

  // ---- 4) the mnemonic (so you can back it up) ----
  console.log("\nYour master mnemonic (back this up somewhere safe):");
  console.log("  " + REAL_MN + "\n");

  process.exit(vectorsOk && uniqueOk ? 0 : 1);
}

main();