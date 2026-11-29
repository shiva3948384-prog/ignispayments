import { findCurrency, type Currency } from "@/lib/currencies";
import { bchAdapter } from "./bch";
import { bitcoinAdapter } from "./bitcoin";
import { dogeAdapter } from "./doge";
import { evmAdapter } from "./evm";
import { solanaAdapter } from "./solana";
import { tonAdapter } from "./ton";
import { tronAdapter } from "./tron";
import type { WatcherAdapter } from "./types";

// Order matters only if two adapters could support the same currency; they can't.
const ADAPTERS: WatcherAdapter[] = [
  bitcoinAdapter,
  bchAdapter,
  dogeAdapter,
  evmAdapter,
  tronAdapter,
  solanaAdapter,
  tonAdapter,
];

/** Pick the adapter that can watch a currency, or null if none can (yet). */
export function adapterFor(currency: Currency): WatcherAdapter | null {
  return ADAPTERS.find((adapter) => adapter.supports(currency)) ?? null;
}

/** Convenience: resolve a currency id then pick its adapter. */
export function adapterForId(currencyId: string): WatcherAdapter | null {
  const currency = findCurrency(currencyId);
  return currency ? adapterFor(currency) : null;
}

export type { BalanceReading, WatcherAdapter } from "./types";
