import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "The terms governing use of the IgnisPayments custodial crypto payment gateway: eligibility, fees, USDT-BEP20 settlement, liability and governing law.",
  alternates: { canonical: "/terms-of-service" },
  // Kept out of the search index until the policy set is reviewed by counsel.
  robots: { index: false, follow: true },
};

export default function TermsPage() {
  return (
    <>
      <SiteNav />
      <main>
        <LegalDoc
          category="Legal"
          title="Terms of Service"
          updated="28 November 2026"
          intro="These terms govern your access to and use of the IgnisPayments gateway and API."
          sections={[
            {
              id: "acceptance",
              heading: "Acceptance of Terms",
              body: (
                <p>
                  By accessing or using IgnisPayments at{" "}
                  <Link href="/">ignispayments.in</Link> (the{" "}
                  &ldquo;Service&rdquo;), you agree to these Terms. If you use the
                  Service on behalf of an organisation, you represent that you are
                  authorised to bind it. If you do not agree, do not use the
                  Service.
                </p>
              ),
            },
            {
              id: "eligibility",
              heading: "Merchant Eligibility",
              body: (
                <p>
                  You must be at least 18 years old, able to form a binding
                  contract, and not located in, or acting on behalf of, a person
                  subject to sanctions. You are responsible for ensuring your
                  business is lawful in your jurisdiction and for obtaining any
                  licences your activities require.
                </p>
              ),
            },
            {
              id: "scope",
              heading: "Custodial Gateway Scope",
              body: (
                <p>
                  IgnisPayments is a <b>custodial</b> cryptocurrency payment
                  gateway. We accept <b>18 cryptocurrencies</b> &mdash; including
                  BTC, ETH, USDT, USDC, SOL, BNB, TRX, TON, DOGE, LTC, BCH, AVAX,
                  POL, DAI and LINK &mdash; and settle every invoice in{" "}
                  <b>USDT-BEP20</b>. We are not a bank, exchange, broker or wallet
                  provider, and we do not provide investment, tax or legal advice.
                </p>
              ),
            },
            {
              id: "account-security",
              heading: "Account & API Key Security",
              body: (
                <p>
                  You are responsible for safeguarding your login credentials and
                  API keys (<code className="mono">igp_live_...</code>). API keys
                  and passwords are stored hashed and must be treated as
                  confidential. Notify us immediately of any suspected compromise.
                  You are responsible for activity conducted under your account and
                  keys, except to the extent caused by our own gross negligence or
                  wilful misconduct.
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
                      <b>Network (gas) fee:</b> a flat <b>$0.01</b> per payment.
                    </li>
                    <li>
                      <b>Swap fee:</b> <b>0.5%</b> when a payment in any
                      cryptocurrency other than USDT-BEP20 is converted to
                      USDT-BEP20; <b>0%</b> when paid directly in USDT-BEP20.
                    </li>
                    <li>
                      <b>Withdrawal commission:</b> <b>5%</b> on withdrawals;{" "}
                      <b>0%</b> for approved/verified accounts.
                    </li>
                  </ul>
                  <p>
                    Fees may be updated with notice and are also shown on the{" "}
                    <Link href="/pricing">pricing page</Link> before you confirm a
                    transaction. Blockchain network fees charged by third-party
                    networks are separate and outside our control.
                  </p>
                </>
              ),
            },
            {
              id: "settlement",
              heading: "Settlement & Minimum Payout",
              body: (
                <p>
                  Invoices settle in USDT-BEP20. The minimum invoice amount is{" "}
                  <b>$0.10</b> and the minimum withdrawal is <b>$1.00</b> in
                  USDT-BEP20. Withdrawals are processed on-chain and may be
                  instant, subject to risk and compliance checks. You may enable
                  optional auto-payouts to a saved BEP20 wallet address and are
                  responsible for the accuracy of that address.
                </p>
              ),
            },
            {
              id: "irreversibility",
              heading: "Blockchain Irreversibility",
              body: (
                <p>
                  Blockchain transactions are irreversible. Once a payment,
                  withdrawal or refund is broadcast and confirmed, it generally
                  cannot be reversed. You are responsible for verifying wallet
                  addresses before submitting them, and we are not liable for funds
                  sent to an incorrect or unsupported address.
                </p>
              ),
            },
            {
              id: "ip",
              heading: "Intellectual Property",
              body: (
                <p>
                  The Service, including its software, design, trademarks and
                  content, is owned by {COMPANY.legalName} or its licensors and is
                  protected by law. You receive a limited, non-exclusive,
                  non-transferable right to use the Service in accordance with
                  these Terms, and you may not copy, reverse-engineer or resell it
                  except as permitted by law.
                </p>
              ),
            },
            {
              id: "disclaimers",
              heading: "Disclaimers",
              body: (
                <p>
                  The Service is provided &ldquo;as is&rdquo; and &ldquo;as
                  available&rdquo;, without warranties of any kind, express or
                  implied, including fitness for a particular purpose,
                  merchantability and non-infringement, to the maximum extent
                  permitted by law. We do not warrant uninterrupted, error-free or
                  secure operation, or that blockchain networks will behave as
                  expected.
                </p>
              ),
            },
            {
              id: "liability",
              heading: "Limitation of Liability",
              body: (
                <p>
                  To the maximum extent permitted by the laws of{" "}
                  {COMPANY.governingLaw}, {COMPANY.legalName} is not liable for
                  indirect, incidental, special, consequential or punitive
                  damages, or for lost profits, revenue, data or digital assets,
                  arising from your use of the Service. Our aggregate liability for
                  any claim is limited to the fees you paid to us in the{" "}
                  <b>three (3) months</b> preceding the event giving rise to the
                  claim.
                </p>
              ),
            },
            {
              id: "termination",
              heading: "Account Suspension & Termination",
              body: (
                <p>
                  We may suspend or terminate your account, or pause settlements,
                  if we reasonably believe you have breached these Terms, engaged
                  in prohibited activity, or where required by law or a competent
                  authority. You may close your account at any time, subject to
                  settlement of outstanding amounts and our record-keeping
                  obligations.
                </p>
              ),
            },
            {
              id: "governing-law",
              heading: "Governing Law",
              body: (
                <p>
                  These Terms shall be governed by and construed in accordance
                  with the laws of India. Any disputes arising out of or in
                  connection with these Terms or the use of IgnisPayments shall be
                  subject to the exclusive jurisdiction of the competent courts
                  located in Agra, Uttar Pradesh, India.
                </p>
              ),
            },
            {
              id: "contact",
              heading: "Contact",
              body: (
                <p>
                  Questions about these Terms may be sent to {COMPANY.supportEmail}{" "}
                  or via the <Link href="/contact">contact page</Link>.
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
