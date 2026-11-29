import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";

export const metadata: Metadata = {
  title: "Refund & Cancellation Policy",
  description:
    "How refunds and cancellations work on IgnisPayments: buyer refunds in USDT-BEP20, refund addresses, the refund lifecycle and the irreversibility of on-chain transfers.",
  alternates: { canonical: "/refund-policy" },
  // Kept out of the search index until the policy set is reviewed by counsel.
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
              heading: "Scope: Merchant and Customer Relationship",
              body: (
                <p>
                  IgnisPayments is a payment gateway. The underlying sale is
                  between you (the merchant) and your customer. This policy
                  describes how the gateway handles cancellations and refunds;
                  your own consumer terms and refund obligations remain your
                  responsibility.
                </p>
              ),
            },
            {
              id: "cancellation",
              heading: "Cancelling Unpaid Invoices",
              body: (
                <p>
                  An unpaid invoice may be cancelled by you or the buyer before a
                  confirming on-chain payment is detected. A cancelled invoice
                  cannot subsequently be paid. No fee applies to cancelling an
                  unpaid invoice.
                </p>
              ),
            },
            {
              id: "buyer-refunds",
              heading: "Refunding Paid Invoices",
              body: (
                <p>
                  Refunds are made in <b>USDT-BEP20</b>. Because crypto payments do
                  not reveal a reusable return address, the merchant must supply the
                  buyer&apos;s BEP20 wallet address through the API or dashboard.
                  Refunds are initiated by the merchant and are not automatic.
                </p>
              ),
            },
            {
              id: "lifecycle",
              heading: "Refund Lifecycle",
              body: (
                <>
                  <p>A refund moves through the following states:</p>
                  <ul>
                    <li>
                      <b>requested</b> &mdash; the merchant has submitted a refund
                      instruction and destination address.
                    </li>
                    <li>
                      <b>processing</b> &mdash; the refund is queued and broadcast
                      to the BEP20 network.
                    </li>
                    <li>
                      <b>paid</b> &mdash; the on-chain transaction is confirmed and
                      the transaction id is recorded.
                    </li>
                    <li>
                      <b>failed</b> &mdash; the refund could not be completed (for
                      example, an invalid address or insufficient balance); the
                      merchant may retry.
                    </li>
                  </ul>
                </>
              ),
            },
            {
              id: "amounts",
              heading: "Refund Amounts & Non-Recoverable Gas Fees",
              body: (
                <p>
                  A refund returns the amount specified by the merchant, up to the
                  value received for the invoice. <b>Network fees already paid to
                  the blockchain are non-recoverable.</b> A new network fee may
                  apply to the refund transaction.
                </p>
              ),
            },
            {
              id: "irreversible",
              heading: "Irreversibility of Wrong Addresses",
              body: (
                <p>
                  Blockchain transfers are irreversible. A refund sent to an
                  incorrect, unsupported or third-party address generally cannot be
                  recalled or recovered. The merchant is responsible for confirming
                  the destination address before submitting a refund.
                </p>
              ),
            },
            {
              id: "chargebacks",
              heading: "No Chargebacks",
              body: (
                <p>
                  Crypto payments have <b>no card-network chargeback mechanism</b>.
                  Disputes are resolved between merchant and customer. We will
                  provide on-chain evidence of the original payment where
                  reasonably requested, but we do not adjudicate commercial
                  disputes.
                </p>
              ),
            },
            {
              id: "contact",
              heading: "Contact",
              body: (
                <p>
                  For refund API details, see the{" "}
                  <Link href="/docs#refunds">refund API documentation</Link> or{" "}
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
