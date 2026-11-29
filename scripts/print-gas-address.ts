// Print the addresses the app derives from the configured mnemonic, so we can
// confirm exactly which wallet the "gas fee" BNB is supposed to live in.
//
//   npx tsx scripts/print-gas-address.ts

import { readFileSync } from "node:fs";

import { findCurrency } from "../src/lib/currencies";
import {
  GAS_DERIVATION_INDEX,
  SETTLEMENT_CURRENCY_ID,
  getAdminPayoutAddress,
} from "../src/lib/settlement";
import { deriveKey } from "../src/lib/wallet";

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}

async function main() {
  const c = findCurrency(SETTLEMENT_CURRENCY_ID);
  if (!c) throw new Error("USDT.BEP20 missing");

  console.log(`settlement currency : ${c.id}`);
  console.log(`gas derivation index: ${GAS_DERIVATION_INDEX}`);
  console.log(`gas wallet address  : ${deriveKey(c, GAS_DERIVATION_INDEX).address}`);
  console.log(`payout address (db) : ${(await getAdminPayoutAddress()) ?? "(unset)"}`);
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exit(1);
});
