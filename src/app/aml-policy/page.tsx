import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "AML / KYC Policy",
  description:
    "How IgnisPayments runs its risk-based AML/CFT program: merchant due diligence, sanctions and PEP screening, on-chain monitoring, record keeping and reporting.",
  alternates: { canonical: "/aml-policy" },
  // Kept out of the search index until the policy set is reviewed by counsel.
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
          intro="IgnisPayments' risk-based approach to preventing money laundering, terrorist financing and sanctions evasion."
          sections={[
            {
              id: "program",
              heading: "Risk-Based Compliance Program",
              body: (
                <>
                  <p>
                    IgnisPayments maintains a risk-based anti-money-laundering and
                    counter-terrorist-financing (AML/CFT) program. This policy
                    describes how we identify merchants, screen for sanctions and
                    politically-exposed-person (PEP) exposure, monitor on-chain
                    activity, and act on suspicious activity.
                  </p>
                  <p>
                    This policy sets out the controls we operate. It is not a
                    representation that IgnisPayments holds any particular licence
                    or registration; where such requirements apply, they depend on
                    the applicable jurisdiction.
                  </p>
                </>
              ),
            },
            {
              id: "cdd",
              heading: "Merchant Due Diligence (CDD)",
              body: (
                <ul>
                  <li>
                    <b>Standard due diligence:</b> email verification at signup,
                    collection of basic business information, and acceptance of our
                    policies.
                  </li>
                  <li>
                    <b>Enhanced due diligence (EDD):</b> identity and business
                    verification &mdash; such as government ID, company
                    registration and beneficial-ownership information &mdash; may
                    be required based on transaction-volume thresholds, risk flags,
                    the nature of the business, or regulatory requirements. We may
                    request source-of-funds or source-of-wealth documentation.
                  </li>
                </ul>
              ),
            },
            {
              id: "sanctions",
              heading: "Sanctions & PEP Screening",
              body: (
                <p>
                  We screen merchants and relevant parties against international
                  sanctions lists (including OFAC, UN and EU lists) and
                  politically-exposed-person (PEP) databases, and we re-screen as
                  lists are updated or as risk changes.
                </p>
              ),
            },
            {
              id: "monitoring",
              heading: "On-Chain Transaction Monitoring",
              body: (
                <p>
                  We perform automated and manual monitoring of blockchain activity
                  for indicators of risk, including exposure to high-risk wallets,
                  mixers or tumblers, darknet-linked or sanctioned addresses, and
                  unusual volume or velocity spikes. Where appropriate, we may
                  request additional information or pause processing.
                </p>
              ),
            },
            {
              id: "freezing",
              heading: "Account Freezing, Source of Funds & Reporting",
              body: (
                <>
                  <p>Where permitted or required by law, we may:</p>
                  <ul>
                    <li>pause settlements or restrict account functionality;</li>
                    <li>request source-of-funds or supporting documentation;</li>
                    <li>
                      report suspicious activity to competent authorities, without
                      prior notice to the account holder where legally permitted.
                    </li>
                  </ul>
                </>
              ),
            },
            {
              id: "records",
              heading: "Record Keeping",
              body: (
                <p>
                  We retain due-diligence, screening and transaction records for
                  the period required by applicable law (generally at least five
                  years).
                </p>
              ),
            },
            {
              id: "cooperation",
              heading: "Cooperation",
              body: (
                <p>
                  We cooperate with competent authorities and may respond to lawful
                  requests for information.
                </p>
              ),
            },
            {
              id: "contact",
              heading: "Contact",
              body: (
                <p>
                  Questions about this policy may be sent to {COMPANY.supportEmail}{" "}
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
