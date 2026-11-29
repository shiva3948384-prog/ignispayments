// Build a wallet payment URI for a checkout, so scanning the QR (or tapping
// "Open in wallet") pre-fills the address AND the exact amount. This is the
// standard, self-custodial equivalent of a card "pay link".
//
//   BTC/LTC/DOGE/BCH : BIP21   (bitcoin:, litecoin:, dogecoin:, bitcoincash:)
//   EVM              : EIP-681 (ethereum:<to>@<chainId>?value=<wei>)
//   Solana           : Solana Pay (solana:<to>?amount=..&spl-token=..)
//   Tron             : tron:<to>?amount=<sun>
//   TON              : ton://transfer/<to>?amount=<nano>
//
// If a chain/currency has no safe URI we fall back to the bare address, which is
// always correct (the checkout also shows the raw address regardless).

import { evmChainId } from "./chains";
import type { Currency } from "./currencies";

/** Convert a fixed-decimal amount string into base units (e.g. wei, sun). */
export function toBaseUnits(amount: string, decimals: number): string {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return "0";
  const [whole, frac = ""] = trimmed.split(".");
  const padded = (frac + "0".repeat(decimals)).slice(0, decimals);
  const combined = (whole + padded).replace(/^0+/, "");
  return combined === "" ? "0" : combined;
}

/**
 * Whether the amount-bearing URI for this coin is understood by mainstream
 * wallets (BIP21, EIP-681 native value, Solana Pay, TON). Token-transfer URIs
 * (EIP-681 `/transfer`, TRC-20) are only read by a few wallets; Binance in
 * particular ignores them and can even surface the token contract as the
 * recipient, so for those we default the QR to the bare deposit address.
 */
export function paymentUriSupportsAmount(currency: Currency | undefined): boolean {
  if (!currency) return false;
  switch (currency.family) {
    case "bitcoin":
    case "litecoin":
    case "dogecoin":
    case "solana":
    case "ton":
      return true;
    case "evm":
    case "tron":
      // Native coins carry a widely-supported `value`/amount; tokens do not.
      return currency.kind !== "token";
  }
}

export function paymentUri(
  currency: Currency | undefined,
  address: string,
  amount: string,
): string {
  if (!currency) return address;

  switch (currency.family) {
    case "bitcoin":
      if (currency.id === "BCH") {
        const bare = address.replace(/^bitcoincash:/i, "");
        return `bitcoincash:${bare}?amount=${amount}`;
      }
      return `bitcoin:${address}?amount=${amount}`;

    case "litecoin":
      return `litecoin:${address}?amount=${amount}`;

    case "dogecoin":
      return `dogecoin:${address}?amount=${amount}`;

    case "evm": {
      const chainId = evmChainId(currency.networkCode);
      if (!chainId) return address;
      const units = toBaseUnits(amount, currency.decimals);
      if (currency.kind === "token" && currency.contract) {
        return `ethereum:${currency.contract}@${chainId}/transfer?address=${address}&uint256=${units}`;
      }
      return `ethereum:${address}@${chainId}?value=${units}`;
    }

    case "tron": {
      // TRC-20 URIs are not uniformly supported by wallets, so for tokens we
      // only pre-fill the address (the amount stays visible on the page). For
      // native TRX we can safely pre-fill the amount in sun.
      if (currency.kind === "token") return `tron:${address}`;
      return `tron:${address}?amount=${toBaseUnits(amount, currency.decimals)}`;
    }

    case "solana": {
      const params = [`amount=${amount}`];
      if (currency.kind === "token" && currency.contract) {
        params.push(`spl-token=${currency.contract}`);
      }
      return `solana:${address}?${params.join("&")}`;
    }

    case "ton": {
      const nano = toBaseUnits(amount, currency.decimals);
      return `ton://transfer/${address}?amount=${nano}`;
    }
  }
}
