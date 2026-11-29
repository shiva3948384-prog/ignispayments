import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "The terms governing use of the IgnisPayments custodial crypto payment gateway. A working draft pending professional legal review.",
  alternates: { canonical: "/terms-of-service" },
  // Unreviewed legal draft: keep it out of the index until legal sign-off.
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
              id: "agreement",
              heading: "Agreement",
              body: (
                <p>
                  By creating an account or using the API you agree to these terms.
                  If you do not agree, do not use the service.
                </p>
              ),
            },
            {
              id: "eligibility",
              heading: "Eligibility",
              body: (
                <p>
                  You must be able to form a binding contract and may use the
                  service only in compliance with applicable law. You are
                  responsible for determining whether your use is lawful in your
                  jurisdiction.
                </p>
              ),
            },
            {
              id: "service",
              heading: "The service",
              body: (
                <p>
                  IgnisPayments is a <b>custodial</b> crypto payment gateway. It
                  accepts payments in supported cryptocurrencies, tracks
                  confirmations, settles each invoice in USDT-BEP20, and pays
                  merchants out on request or automatically. The service depends on
                  third-party blockchains and node providers and is provided on an
                  &ldquo;as available&rdquo; basis.
                </p>
              ),
            },
            {
              id: "accounts",
              heading: "Your account",
              body: (
                <p>
                  Keep your credentials and API key confidential. You are
                  responsible for all activity under your account. Notify us
                  promptly of any suspected compromise.
                </p>
              ),
            },
            {
              id: "fees",
              heading: "Fees",
              body: (
                <p>
                  Fees are described on the <Link href="/pricing">pricing page</Link>
                  : a flat $0.01 network fee per payment, a 0.5% swap fee when a
                  paid coin is converted to USDT (0% for USDT-BEP20), and a 5%
                  withdrawal commission (0% for approved accounts). Fees may change
                  with notice.
                </p>
              ),
            },
            {
              id: "merchant-obligations",
              heading: "Merchant obligations",
              body: (
                <ul>
                  <li>Comply with the law applicable to your business and customers.</li>
                  <li>Do not use the service for prohibited activity (see the acceptable use policy).</li>
                  <li>Keep payout addresses accurate; funds sent to a wrong address may be unrecoverable.</li>
                  <li>Honour your own refund and consumer obligations.</li>
                </ul>
              ),
            },
            {
              id: "settlement",
              heading: "Settlement &amp; withdrawals",
              body: (
                <p>
                  Balances are held in USDT-BEP20 and withdrawn to the address you
                  provide, subject to a $1 minimum. Withdrawals return an on-chain
                  transaction id. Blockchain networks are irreversible: a payment
                  or payout sent to an incorrect address cannot generally be
                  recalled.
                </p>
              ),
            },
            {
              id: "refunds",
              heading: "Refunds",
              body: (
                <p>
                  Refunds are USDT-BEP20 payouts to a buyer address you supply, as
                  described in the <Link href="/refund-policy">refund policy</Link>.
                </p>
              ),
            },
            {
              id: "ip",
              heading: "Intellectual property",
              body: (
                <p>
                  The service, its software and its branding remain our property or
                  that of our licensors. These terms grant you no ownership, only a
                  limited right to use the service.
                </p>
              ),
            },
            {
              id: "disclaimer",
              heading: "Disclaimers",
              body: (
                <p>
                  The service is provided without warranties of any kind to the
                  extent permitted by law. We do not warrant uninterrupted
                  availability or that every blockchain or price feed will be
                  available at all times.
                </p>
              ),
            },
            {
              id: "liability",
              heading: "Limitation of liability",
              body: (
                <p>
                  To the extent permitted by law, we are not liable for indirect or
                  consequential losses, including lost profits or losses arising
                  from blockchain irreversibility, third-party provider outages, or
                  your own address errors.
                </p>
              ),
            },
            {
              id: "termination",
              heading: "Termination",
              body: (
                <p>
                  You may stop using the service at any time. We may suspend or
                  terminate access for breach, prohibited use, or legal
                  requirements, after which any remaining balance may be settled
                  subject to applicable law.
                </p>
              ),
            },
            {
              id: "governing-law",
              heading: "Governing law",
              body: (
                <p>
                  Governing law and jurisdiction are {COMPANY.governingLaw} and are
                  pending verification.
                </p>
              ),
            },
            {
              id: "contact",
              heading: "Contact",
              body: (
                <p>
                  Questions about these terms: use the{" "}
                  <Link href="/contact">contact page</Link>.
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
