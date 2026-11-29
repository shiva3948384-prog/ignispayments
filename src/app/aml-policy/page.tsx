import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";

export const metadata: Metadata = {
  title: "AML / KYC Policy",
  description:
    "IgnisPayments anti-money-laundering and customer due diligence approach: scope, risk-based measures, monitoring, record keeping and the limitations of a draft, unreviewed policy.",
  alternates: { canonical: "/aml-policy" },
  // Unreviewed legal draft: keep it out of the index until legal sign-off.
  robots: { index: false, follow: true },
};

export default function AmlPolicyPage() {
  return (
    <>
      <SiteNav />
      <main>
        <LegalDoc
          category="Legal"
          title="Anti-Money Laundering (AML / KYC) Policy"
          updated="28 November 2026"
          intro="Our working approach to preventing money laundering, terrorist financing and sanctions evasion on the IgnisPayments platform."
          sections={[
            {
              id: "commitment",
              heading: "Commitment",
              body: (
                <p>
                  We are committed to using the platform only for legitimate
                  activity and to cooperating with lawful requests from competent
                  authorities.
                </p>
              ),
            },
            {
              id: "status",
              heading: "Regulatory status",
              body: (
                <>
                  <p>
                    IgnisPayments does <b>not</b> claim to be a registered or
                    licensed financial entity. Whether the operator is required to
                    register with a financial-intelligence unit or other regulator
                    — and, if so, which — depends on the governing jurisdiction and
                    the nature of the business, both of which are pending
                    verification.
                  </p>
                  <p className="muted">
                    Do not treat this document as evidence of any registration,
                    licence or approval.
                  </p>
                </>
              ),
            },
            {
              id: "scope",
              heading: "Scope",
              body: (
                <p>
                  This policy applies to merchants (account holders) and, where
                  relevant, to transaction activity processed through the platform.
                </p>
              ),
            },
            {
              id: "cdd",
              heading: "Customer due diligence",
              body: (
                <ul>
                  <li>Identify merchants at onboarding and verify the email address they provide.</li>
                  <li>Apply a risk-based approach to requesting additional information.</li>
                  <li>Keep identity and transaction records as required by applicable law.</li>
                </ul>
              ),
            },
            {
              id: "sanctions",
              heading: "Sanctions &amp; PEP screening",
              body: (
                <p>
                  Where required, merchants and beneficial owners may be screened
                  against applicable sanctions and politically-exposed-person
                  lists. Operation of such screening depends on the governing
                  jurisdiction being confirmed.
                </p>
              ),
            },
            {
              id: "monitoring",
              heading: "Transaction monitoring",
              body: (
                <p>
                  On-chain payment data is inherently public and traceable. We
                  review activity for patterns consistent with abuse and may
                  suspend accounts pending review.
                </p>
              ),
            },
            {
              id: "reporting",
              heading: "Reporting",
              body: (
                <p>
                  Suspected illicit activity may be reported to the appropriate
                  authorities as required by applicable law.
                </p>
              ),
            },
            {
              id: "prohibited",
              heading: "Prohibited activity",
              body: (
                <p>
                  Activity listed in the{" "}
                  <Link href="/acceptable-use-policy">acceptable use policy</Link>{" "}
                  may lead to suspension and a report.
                </p>
              ),
            },
            {
              id: "limitations",
              heading: "Limitations",
              body: (
                <p>
                  This is a working draft. It has not been reviewed by qualified
                  legal or compliance professionals, and it does not by itself make
                  the platform compliant with any specific regime.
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
