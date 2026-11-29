import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "Merchant Agreement",
  description:
    "The agreement between IgnisPayments and a merchant for payment processing, settlement and withdrawals. A working draft pending professional review.",
  alternates: { canonical: "/merchant-agreement" },
  // Unreviewed legal draft: keep it out of the index until legal sign-off.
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
                  The parties are the merchant account holder and IgnisPayments,
                  acting through {COMPANY.legalName} (pending verification).
                </p>
              ),
            },
            {
              id: "onboarding",
              heading: "Onboarding &amp; verification",
              body: (
                <p>
                  Access to the API is granted after account creation and email
                  confirmation. Additional verification may be required under the{" "}
                  <Link href="/aml-policy">AML / KYC policy</Link>.
                </p>
              ),
            },
            {
              id: "services",
              heading: "Services",
              body: (
                <p>
                  IgnisPayments provides a custodial gateway: it creates invoices,
                  accepts supported cryptocurrencies, tracks confirmations, and
                  settles each invoice in USDT-BEP20.
                </p>
              ),
            },
            {
              id: "fees",
              heading: "Fees &amp; settlement",
              body: (
                <p>
                  A flat $0.01 network fee per payment, a 0.5% swap fee when a paid
                  coin is converted to USDT (0% for USDT-BEP20), and a 5%
                  withdrawal commission (0% for approved accounts) apply. See the{" "}
                  <Link href="/pricing">pricing page</Link>.
                </p>
              ),
            },
            {
              id: "payouts",
              heading: "Payouts",
              body: (
                <p>
                  Balances are withdrawn to the BEP20 address you save, subject to
                  a $1 minimum. Auto-withdraw pays the available balance to that
                  address once it clears the minimum.
                </p>
              ),
            },
            {
              id: "responsibilities",
              heading: "Merchant responsibilities",
              body: (
                <ul>
                  <li>Provide accurate business, account and payout information.</li>
                  <li>Comply with all laws applicable to your business and customers.</li>
                  <li>Keep your API key secret and your account secure.</li>
                  <li>Resolve customer disputes and refunds consistent with your own terms and this platform&apos;s policies.</li>
                </ul>
              ),
            },
            {
              id: "prohibited",
              heading: "Prohibited business",
              body: (
                <p>
                  You may not process activity prohibited by the{" "}
                  <Link href="/acceptable-use-policy">acceptable use policy</Link>.
                </p>
              ),
            },
            {
              id: "data",
              heading: "Data protection",
              body: (
                <p>
                  Each party complies with the data-protection laws applicable to
                  it. Our handling of personal data is described in the{" "}
                  <Link href="/privacy-policy">privacy policy</Link>.
                </p>
              ),
            },
            {
              id: "term",
              heading: "Term &amp; termination",
              body: (
                <p>
                  Either party may terminate. On termination, any remaining balance
                  may be settled subject to applicable law and pending
                  investigations.
                </p>
              ),
            },
            {
              id: "liability",
              heading: "Liability",
              body: (
                <p>
                  Liability is limited as set out in the Terms of Service. The
                  gateway is not liable for losses caused by blockchain
                  irreversibility, incorrect payout addresses, or third-party
                  provider outages.
                </p>
              ),
            },
            {
              id: "law",
              heading: "Governing law",
              body: (
                <p>
                  Governing law and jurisdiction: {COMPANY.governingLaw} (pending
                  verification).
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
