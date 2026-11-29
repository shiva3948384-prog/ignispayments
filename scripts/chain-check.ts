// Live connectivity self-test for every chain adapter.
//
//   npx tsx scripts/chain-check.ts
//
// For each supported network it reads the chain tip height and the balance of a
// well-known address, so you can confirm the watcher can actually reach every
// node before relying on it. Nothing here touches the database.

import { findCurrency } from "../src/lib/currencies";
import { formatUnits } from "../src/lib/units";
import { adapterForId } from "../src/lib/watcher/index";

// Known, long-lived addresses with non-trivial balances (or all-zero for the
// EVM sample) — enough to prove balance parsing works end to end.
const SAMPLES: Array<{ currency: string; address: string; note: string }> = [
  {
    currency: "BTC",
    address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
    note: "Bitcoin genesis coinbase",
  },
  {
    currency: "ETH",
    address: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94",
    note: "known empty test address",
  },
  {
    currency: "USDT.ERC20",
    address: "0x28C6c06298d514Db089934071355E5743bf21d60",
    note: "Binance hot wallet (ERC-20 USDT holder)",
  },
  {
    currency: "USDT.TRC20",
    address: "TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G",
    note: "Binance hot wallet (Tron)",
  },
  {
    currency: "TRX",
    address: "TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G",
    note: "Binance hot wallet (Tron)",
  },
  {
    currency: "SOL",
    address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    note: "sample Solana account",
  },
  {
    currency: "BCH",
    address: "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu",
    note: "well-known BCH address (many UTXOs)",
  },
  {
    currency: "DOGE",
    address: "D8AXXiGEZeZnMKTKnC9AWB3YUU4jfMAmYU",
    note: "a real Dogecoin address with a balance",
  },
  {
    currency: "TON",
    address: "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N",
    note: "a real Toncoin address with a balance",
  },
];

async function main(): Promise<void> {
  let failures = 0;

  for (const sample of SAMPLES) {
    const currency = findCurrency(sample.currency);
    if (!currency) {
      console.log(`?  ${sample.currency.padEnd(12)} unknown currency id`);
      failures++;
      continue;
    }

    const adapter = adapterForId(currency.id);
    if (!adapter) {
      console.log(`–  ${currency.id.padEnd(12)} no adapter (not watched yet)`);
      continue;
    }

    try {
      const height = await adapter.getHeight(currency);
      const reading = await adapter.getReading(currency, sample.address, height);
      const human = formatUnits(reading.balance, currency.decimals);
      const tx = reading.txid ? ` tx=${reading.txid.slice(0, 12)}…` : "";
      console.log(
        `✓  ${currency.id.padEnd(12)} tip=${String(height).padEnd(10)} ` +
          `balance=${human} ${currency.symbol}${tx}  (${sample.note})`,
      );
    } catch (err) {
      failures++;
      console.log(`✗  ${currency.id.padEnd(12)} FAILED: ${(err as Error).message}`);
    }
  }

  console.log(
    failures === 0
      ? "\nAll adapters responded. The watcher can reach every node."
      : `\n${failures} adapter(s) failed.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
