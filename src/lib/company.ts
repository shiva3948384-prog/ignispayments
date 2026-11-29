/**
 * Business and contact details shown on public pages.
 *
 * These are the operator's current published details. Keep them here as the
 * single source of truth so every page (legal, about, contact, security) stays
 * consistent. Update the legal pages together with any change to the name,
 * registered address or governing law.
 */
export const COMPANY = {
  legalName: "IgnisPayments",
  registeredAddress: "Agra, India",
  governingLaw: "India",
  supportEmail: "hello@ignispayments.in",
  contactEmail: "hello@ignispayments.in",
  phone: "9557825058",
  isPlaceholder: false,
} as const;

/** Shown anywhere a real, verified figure is not yet available. */
export const INSUFFICIENT_DATA =
  "Insufficient historical data — monitoring has not recorded enough samples yet.";
