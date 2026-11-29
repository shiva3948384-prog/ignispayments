/**
 * Business and contact details shown on public pages.
 *
 * IMPORTANT — placeholders only.
 *
 * Do NOT invent or publish a legal entity name, registration number, business
 * address, phone number or support inbox. Every value below is an explicit
 * placeholder that must be replaced with *verified* information before these
 * pages are considered final. See `docs/compliance/LEGAL_REVIEW_CHECKLIST.md`.
 *
 * `isPlaceholder` stays `true` until an operator has confirmed and replaced
 * every field; the UI uses it to warn that the content is not yet publishable.
 */
export const COMPANY = {
  legalName: "[Legal entity name — pending verification]",
  registeredAddress: "[Registered address — pending verification]",
  governingLaw: "[Governing jurisdiction — pending verification]",
  supportEmail: "[Support email — pending verification]",
  contactEmail: "[Contact email — pending verification]",
  phone: "[Phone — pending verification]",
  isPlaceholder: true,
} as const;

/** Shown on every unreviewed policy page. Kept neutral and factual. */
export const LEGAL_DRAFT_NOTICE =
  "This document is a working draft. It has not yet been reviewed or approved by qualified legal counsel and the bracketed business details above are placeholders. Do not rely on it as a final agreement until the review checklist is complete.";

/** Shown anywhere a real, verified figure is not yet available. */
export const INSUFFICIENT_DATA =
  "Insufficient historical data — monitoring has not recorded enough samples yet.";
