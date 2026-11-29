// Shared constants for the public demo checkout (/demo).
//
// The demo invoice is intentionally gas-waived so a nominal $0.10 price reads
// as $0.10 end to end. This only applies to the internal demo merchant; real
// merchant invoices always carry live gas.

export const DEMO_MERCHANT_EMAIL = "demo@ignispayments.in";

/** Merchant list price for the demo, in USD. */
export const DEMO_AMOUNT_USD = "0.1";

/** The same price as an 18-decimal fixed string (the ledger's USD precision). */
export const DEMO_BASE_18 = "0.100000000000000000";

/** True when a payment belongs to the internal demo merchant. */
export function isDemoMerchantEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase() === DEMO_MERCHANT_EMAIL;
}