// Buyer-initiated cancellation of an unpaid invoice.
//
// A payment can only be cancelled while no funds have arrived: once even one
// base unit is on-chain the money is real and the merchant must settle it
// (the watcher will mark it partially_paid/underpaid instead). `expired` is
// allowed because an expired invoice that never received funds is equivalent
// to a cancellation and may still have a merchant cancel_url attached.

/** True when a fixed-decimal string represents zero (or is absent). */
export function isZeroAmount(value: string | null | undefined): boolean {
  return !value || !/[1-9]/.test(value);
}

/** Statuses from which an unpaid invoice may still be cancelled. */
export const CANCELLABLE_STATUSES = ["waiting", "expired"] as const;

export function canCancel(status: string, amountReceived: string): boolean {
  return (
    isZeroAmount(amountReceived) &&
    (CANCELLABLE_STATUSES as readonly string[]).includes(status)
  );
}