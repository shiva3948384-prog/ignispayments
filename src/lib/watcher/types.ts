import type { Currency } from "@/lib/currencies";

/** What a single address read tells us about the chain state. */
export type BalanceReading = {
  /** Total balance held by the address, in the currency's base units. */
  balance: bigint;
  /** The txid of the inbound payment, when the chain lets us read history. */
  txid?: string | null;
  /** Block height the inbound tx was mined at, when known (null = unconfirmed). */
  txHeight?: number | null;
};

/**
 * A chain adapter knows how to (a) report the chain tip height and
 * (b) read the balance of a deposit address for the currencies it supports.
 */
export interface WatcherAdapter {
  /** Whether this adapter can watch the given currency. */
  supports(currency: Currency): boolean;
  /** Current chain tip height, or null if the node does not expose one. */
  getHeight(currency: Currency): Promise<number | null>;
  /** Read an address balance (and, where possible, the paying tx). */
  getReading(
    currency: Currency,
    address: string,
    tipHeight: number | null,
  ): Promise<BalanceReading>;
}
