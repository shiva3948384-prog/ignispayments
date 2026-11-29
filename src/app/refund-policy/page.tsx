import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";

export const metadata: Metadata = {
  title: "Refund & Cancellation Policy",
  description:
    "How refunds and cancellations work on IgnisPayments: buyer refunds in USDT-BEP20, refund addresses, processing times and the irreversibility of on-chain transfers.",
  alternates: { canonical: "/refund-policy" },
  // Unreviewed legal draft: keep it out of the index until legal sign-off.
  robots: { index: false, follow: true },
};

export default function RefundPolicyPage() {
  return (
    <>
      <SiteNav />
      <main>
        <LegalDoc
          category="Legal"
          title="Refund & Cancellation Policy"
          updated="28 November 2026"
          intro="How refunds and cancellations are handled for payments processed through IgnisPayments."
          sections={[
            {
              id: "scope",
              heading: "Scope",
              body: (
                <p>
                  IgnisPayments is a payment gateway. The sale itself is between
                  you (the merchant) and your customer. This policy describes how
                  the gateway moves funds, not your own consumer terms, which
                  remain your responsibility.
                </p>
              ),
            },
            {
              id: "cancellation",
              heading: "Cancelling an unpaid invoice",
              body: (
                <p>
                  An unpaid invoice can be cancelled by you or the buyer before a
                  confirming payment is detected. A cancelled invoice cannot be
                  paid afterwards.
                </p>
              ),
            },
            {
              id: "buyer-refunds",
              heading: "Refunding a paid invoice",
              body: (
                <p>
                  Refunds are made in <b>USDT-BEP20</b>. Because crypto payments do
                  not reveal a reusable return address, you must supply a BEP20
                  address to send the refund to, either through the API or the
                  dashboard.
                </p>
              ),
            },
            {
              id: "processing",
              heading: "Processing",
              body: (
                <p>
                  Refund requests move through a requested, processing and paid (or
                  failed) lifecycle. The on-chain transaction id is recorded once
                  the refund is sent.
                </p>
              ),
            },
            {
              id: "amounts",
              heading: "Refund amounts",
              body: (
                <p>
                  A refund returns the amount you specify, up to the value
                  received for the invoice. Network fees already paid to the
                  blockchain are not recoverable.
                </p>
              ),
            },
            {
              id: "irreversible",
              heading: "Irreversibility",
              body: (
                <p>
                  Blockchain transfers are irreversible. A refund sent to an
                  incorrect or unsupported address generally cannot be recalled.
                  Always confirm the destination address before submitting a
                  refund.
                </p>
              ),
            },
            {
              id: "chargebacks",
              heading: "Chargebacks",
              body: (
                <p>
                  Crypto payments have no card-network chargeback mechanism.
                  Disputes are resolved between merchant and customer, with the
                  gateway providing the on-chain evidence of the original payment.
                </p>
              ),
            },
            {
              id: "contact",
              heading: "Questions",
              body: (
                <p>
                  See the <Link href="/docs#refunds">refund API</Link> or{" "}
                  <Link href="/contact">contact us</Link>.
                </p>
              ),
            },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
