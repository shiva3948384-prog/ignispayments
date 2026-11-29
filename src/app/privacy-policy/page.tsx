import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How IgnisPayments collects, uses, stores and protects personal and transactional data. A working draft pending professional legal review.",
  alternates: { canonical: "/privacy-policy" },
  // Unreviewed legal draft: keep it out of the index until legal sign-off.
  robots: { index: false, follow: true },
};

export default function PrivacyPolicyPage() {
  return (
    <>
      <SiteNav />
      <main>
        <LegalDoc
          category="Legal"
          title="Privacy Policy"
          updated="28 November 2026"
          intro="This policy explains what personal data IgnisPayments processes, why, and the choices available to you."
          sections={[
            {
              id: "who-we-are",
              heading: "Who we are",
              body: (
                <>
                  <p>
                    IgnisPayments (&ldquo;we&rdquo;, &ldquo;us&rdquo;) operates a
                    custodial cryptocurrency payment gateway reachable at{" "}
                    <Link href="/">ignispayments.in</Link>. The legal entity,
                    registered address and governing jurisdiction are{" "}
                    {COMPANY.legalName}, {COMPANY.registeredAddress} and{" "}
                    {COMPANY.governingLaw} respectively, pending verification.
                  </p>
                </>
              ),
            },
            {
              id: "data-we-collect",
              heading: "Data we collect",
              body: (
                <ul>
                  <li>
                    <b>Account data:</b> email address, a hashed password, and
                    optional display name.
                  </li>
                  <li>
                    <b>API &amp; usage data:</b> API key hashes and last-used
                    timestamps, request metadata and security/rate-limit counters.
                  </li>
                  <li>
                    <b>Transactional data:</b> invoices you create, amounts,
                    currencies, blockchain addresses, transaction ids and webhook
                    delivery records.
                  </li>
                  <li>
                    <b>Technical data:</b> IP address and browser headers used for
                    security and abuse prevention.
                  </li>
                </ul>
              ),
            },
            {
              id: "how-we-use",
              heading: "How we use data",
              body: (
                <ul>
                  <li>To provide the gateway: create invoices, detect payments, settle and pay out.</li>
                  <li>To secure the service: authenticate requests, prevent abuse and investigate incidents.</li>
                  <li>To support you and meet legal obligations where they apply.</li>
                </ul>
              ),
            },
            {
              id: "legal-basis",
              heading: "Legal basis",
              body: (
                <p>
                  Where a legal basis is required, processing relies on performance
                  of a contract, our legitimate interests in securing the service,
                  and compliance with applicable law. The applicable framework
                  depends on the governing jurisdiction, which is pending
                  verification.
                </p>
              ),
            },
            {
              id: "sharing",
              heading: "Sharing",
              body: (
                <p>
                  We share data only with service providers needed to run the
                  platform (hosting, database, email delivery, blockchain data
                  providers) and where required by law. We do not sell personal
                  data or use third-party advertising trackers.
                </p>
              ),
            },
            {
              id: "retention",
              heading: "Retention",
              body: (
                <p>
                  Account and transactional records are retained while your account
                  is active and for a period afterwards as required for security,
                  reconciliation and legal obligations. Specific retention periods
                  depend on the governing jurisdiction.
                </p>
              ),
            },
            {
              id: "security",
              heading: "Security",
              body: (
                <p>
                  We apply hashed credentials, signed sessions, HMAC-signed webhooks,
                  strict security headers, rate limiting and access controls. See
                  the <Link href="/security">security page</Link>. No method of
                  transmission or storage is perfectly secure, so we cannot promise
                  absolute security.
                </p>
              ),
            },
            {
              id: "your-rights",
              heading: "Your rights",
              body: (
                <p>
                  Subject to applicable law you may request access to, correction
                  of, or deletion of your personal data, and may object to certain
                  processing. Requests can be made through the{" "}
                  <Link href="/contact">contact page</Link>.
                </p>
              ),
            },
            {
              id: "cookies",
              heading: "Cookies",
              body: (
                <p>
                  We use only strictly necessary cookies to keep you signed in and
                  to secure forms. See the{" "}
                  <Link href="/cookie-policy">cookie policy</Link>.
                </p>
              ),
            },
            {
              id: "changes",
              heading: "Changes",
              body: (
                <p>
                  We may update this policy. Material changes will be reflected by
                  the &ldquo;last updated&rdquo; date above.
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
