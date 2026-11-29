import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "Merchant Agreement",
  description:
    "The agreement between IgnisPayments and a merchant for payment processing, USDT-BEP20 settlement, fees, indemnity, liability and termination.",
  alternates: { canonical: "/merchant-agreement" },
  // Kept out of the search index until the policy set is reviewed by counsel.
  robots: { index: false, follow: true },
};

export default function MerchantAgreementPage() {
  return (
    <>
      <SiteNav />
      <main>
        <LegalDoc
          category="Legal"
          title="Merchant Agreement"
          updated="28 November 2026"
          intro="This agreement supplements the Terms of Service and applies specifically to merchants who process payments through IgnisPayments."
          sections={[
            {
              id: "parties",
              heading: "Parties",
              body: (
                <p>
                  This Merchant Agreement (&ldquo;Agreement&rdquo;) is between{" "}
                  {COMPANY.legalName}, with its business address at{" "}
                  {COMPANY.registeredAddress} (&ldquo;IgnisPayments&rdquo;,{" "}
                  &ldquo;we&rdquo;), and the merchant that registers for the
                  Service (&ldquo;Merchant&rdquo;, &ldquo;you&rdquo;). By
                  registering, you agree to this Agreement, which incorporates our
                  Terms of Service, Acceptable Use Policy, AML/KYC Policy and
                  Refund &amp; Cancellation Policy.
                </p>
              ),
            },
            {
              id: "services",
              heading: "Services",
              body: (
                <p>
                  We provide a <b>custodial</b> cryptocurrency payment gateway
                  accepting <b>18 cryptocurrencies</b> and settling every invoice
                  in <b>USDT-BEP20</b>. We are not a bank, exchange or wallet
                  provider and do not provide legal, tax or investment advice.
                </p>
              ),
            },
            {
              id: "fees",
              heading: "Fees",
              body: (
                <>
                  <ul>
                    <li>
                      <b>Network (gas) fee:</b> flat <b>$0.01</b> per payment.
                    </li>
                    <li>
                      <b>Swap fee:</b> <b>0.5%</b> when a payment in a
                      cryptocurrency other than USDT-BEP20 is converted to
                      USDT-BEP20; <b>0%</b> when paid directly in USDT-BEP20.
                    </li>
                    <li>
                      <b>Withdrawal commission:</b> <b>5%</b>; <b>0%</b> for
                      approved/verified accounts.
                    </li>
                  </ul>
                  <p>
                    Fees are aligned with the{" "}
                    <Link href="/terms-of-service">Terms of Service</Link> and may
                    be updated with notice. See the{" "}
                    <Link href="/pricing">pricing page</Link>.
                  </p>
                </>
              ),
            },
            {
              id: "settlement",
              heading: "Settlement & Withdrawals",
              body: (
                <p>
                  Invoices settle in USDT-BEP20. The minimum withdrawal is{" "}
                  <b>$1.00</b> in USDT-BEP20. Withdrawals may be instant, subject
                  to risk and compliance checks. The Merchant may enable optional
                  auto-payouts to a saved BEP20 address and is solely responsible
                  for the accuracy of that address.
                </p>
              ),
            },
            {
              id: "responsibilities",
              heading: "Merchant Responsibilities",
              body: (
                <>
                  <p>The Merchant is solely responsible for:</p>
                  <ul>
                    <li>
                      the lawfulness of its business and products in its
                      jurisdiction;
                    </li>
                    <li>
                      obtaining any required licences, permits and consumer
                      disclosures;
                    </li>
                    <li>its own tax reporting and payment obligations;</li>
                    <li>
                      complying with this Agreement and all applicable laws,
                      including AML, sanctions and consumer-protection laws;
                    </li>
                    <li>
                      ensuring it does not process prohibited or restricted
                      categories without prior written approval.
                    </li>
                  </ul>
                </>
              ),
            },
            {
              id: "refunds",
              heading: "Refunds & Chargebacks",
              body: (
                <p>
                  Refunds are made in USDT-BEP20 to a buyer address supplied by the
                  Merchant. Network fees already paid are non-recoverable. Crypto
                  payments have no card-network chargebacks; disputes are resolved
                  between the Merchant and its customer. See the{" "}
                  <Link href="/refund-policy">Refund &amp; Cancellation Policy</Link>
                  .
                </p>
              ),
            },
            {
              id: "indemnification",
              heading: "Indemnification",
              body: (
                <p>
                  The Merchant will indemnify and hold harmless{" "}
                  {COMPANY.legalName} and its officers, employees and agents from
                  any claims, losses, liabilities and expenses (including
                  reasonable legal fees) arising from the Merchant&apos;s breach of
                  this Agreement, its products or services, or its violation of law
                  or third-party rights.
                </p>
              ),
            },
            {
              id: "liability",
              heading: "Limitation of Liability",
              body: (
                <p>
                  To the maximum extent permitted by the laws of{" "}
                  {COMPANY.governingLaw}, we are not liable for indirect,
                  incidental, special, consequential or punitive damages, or for
                  lost profits, revenue, data or digital assets. Our aggregate
                  liability is limited to the fees paid by the Merchant in the{" "}
                  <b>three (3) months</b> preceding the claim.
                </p>
              ),
            },
            {
              id: "term",
              heading: "Term & Termination",
              body: (
                <p>
                  This Agreement continues while the Merchant uses the Service.
                  Either party may terminate as provided in the Terms of Service.
                  We may suspend or terminate immediately for breach, prohibited
                  activity, or where required by law. Termination does not relieve
                  the Merchant of accrued obligations.
                </p>
              ),
            },
            {
              id: "law",
              heading: "Governing Law",
              body: (
                <p>
                  This Agreement shall be governed by and construed in accordance
                  with the laws of India. Any disputes arising out of or in
                  connection with this Agreement or the use of IgnisPayments shall
                  be subject to the exclusive jurisdiction of the competent courts
                  located in Agra, Uttar Pradesh, India.
                </p>
              ),
            },
            {
              id: "entire-agreement",
              heading: "Entire Agreement",
              body: (
                <p>
                  This Agreement, together with the policies it incorporates, is
                  the entire agreement between the parties on its subject and
                  supersedes prior understandings. Amendments take effect when
                  posted, with the &ldquo;Last updated&rdquo; date.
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
