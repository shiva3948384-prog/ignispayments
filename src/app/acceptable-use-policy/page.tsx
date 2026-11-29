import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";

export const metadata: Metadata = {
  title: "Acceptable Use Policy",
  description:
    "What may and may not be processed through IgnisPayments, with enforcement and reporting details. A working draft pending professional review.",
  alternates: { canonical: "/acceptable-use-policy" },
  // Unreviewed legal draft: keep it out of the index until legal sign-off.
  robots: { index: false, follow: true },
};

export default function AcceptableUsePage() {
  return (
    <>
      <SiteNav />
      <main>
        <LegalDoc
          category="Legal"
          title="Acceptable Use Policy"
          updated="28 November 2026"
          intro="The activities IgnisPayments prohibits, and how violations are handled."
          sections={[
            {
              id: "prohibited",
              heading: "Prohibited activities",
              body: (
                <ul>
                  <li>Any unlawful activity, including fraud, theft and market manipulation.</li>
                  <li>Money laundering, terrorist financing and sanctions evasion.</li>
                  <li>Sale of illegal goods or services, including controlled substances.</li>
                  <li>Content that exploits or endangers minors.</li>
                  <li>Trafficking in stolen data, malware, or hacking services.</li>
                  <li>Deceptive schemes, fake investment offers and Ponzi/pyramid structures.</li>
                  <li>Intellectual-property infringement.</li>
                  <li>Attempting to compromise, probe or overload the platform.</li>
                </ul>
              ),
            },
            {
              id: "restricted",
              heading: "Restricted categories",
              body: (
                <p>
                  Some categories may be permitted only with additional review
                  and/or screening. Whether a category is restricted depends on the
                  governing jurisdiction and applicable law, which are pending
                  verification.
                </p>
              ),
            },
            {
              id: "enforcement",
              heading: "Enforcement",
              body: (
                <p>
                  We may suspend or terminate accounts, withhold settlement pending
                  review, and report suspected violations to the appropriate
                  authorities.
                </p>
              ),
            },
            {
              id: "reporting",
              heading: "Reporting abuse",
              body: (
                <p>
                  Report suspected abuse of the platform through the{" "}
                  <Link href="/contact">contact page</Link>. Do not test against
                  live customer funds or data.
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
