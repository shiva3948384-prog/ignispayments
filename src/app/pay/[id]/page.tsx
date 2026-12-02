import type { Metadata } from "next";

import { CheckoutLoader } from "./checkout-loader";

// Checkout pages are private (unguessable ids) and must never be indexed.
export const metadata: Metadata = {
  title: "IgnisPayments · Secure checkout",
  description: "Pay with cryptocurrency. Funds go directly to the merchant wallet.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function PayPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <div className="checkout-page">
      <CheckoutLoader id={id} />
    </div>
  );
}
