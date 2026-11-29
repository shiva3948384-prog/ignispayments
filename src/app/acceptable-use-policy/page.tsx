import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "Acceptable Use Policy",
  description:
    "The activities IgnisPayments prohibits, the categories that require prior written approval, and how violations are enforced and reported.",
  alternates: { canonical: "/acceptable-use-policy" },
  // Kept out of the search index until the policy set is reviewed by counsel.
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
          intro="This policy sets out what may and may not be processed through IgnisPayments. It applies to all merchants, users and API integrations."
          sections={[
            {
              id: "prohibited",
              heading: "Prohibited Activities",
              body: (
                <>
                  <p>
                    You must not use the Service for, or to facilitate, any of the
                    following:
                  </p>
                  <ul>
                    <li>fraud, scams or deceptive practices;</li>
                    <li>
                      money laundering, terrorist financing or sanctions evasion;
                    </li>
                    <li>
                      child sexual abuse material (CSAM) or the exploitation of
                      minors;
                    </li>
                    <li>
                      stolen data, malware, ransomware, hacking or unauthorised
                      access;
                    </li>
                    <li>
                      Ponzi, pyramid or other fraudulent investment schemes;
                    </li>
                    <li>
                      illegal drugs, controlled substances or illegal weapons;
                    </li>
                    <li>infringement of intellectual-property rights;</li>
                    <li>
                      API abuse, automated attacks, denial-of-service, or attempts
                      to bypass rate limits or security controls;
                    </li>
                    <li>
                      any activity that is illegal under the laws of{" "}
                      {COMPANY.governingLaw} or the law applicable to you.
                    </li>
                  </ul>
                </>
              ),
            },
            {
              id: "restricted",
              heading: "Restricted Categories (Prior Written Approval Required)",
              body: (
                <>
                  <p>
                    The following categories require our prior written approval and
                    enhanced due diligence before processing:
                  </p>
                  <ul>
                    <li>iGaming and online gambling;</li>
                    <li>adult content and related services;</li>
                    <li>
                      unregulated forex, binary options and similar speculative
                      products;
                    </li>
                    <li>
                      high-risk financial services (for example, unlicensed lending
                      or money transmission).
                    </li>
                  </ul>
                  <p>
                    Approval may be withheld or withdrawn at our discretion and is
                    subject to compliance checks.
                  </p>
                </>
              ),
            },
            {
              id: "enforcement",
              heading: "Enforcement",
              body: (
                <p>
                  We may monitor usage, suspend or terminate accounts, pause
                  settlements, and report unlawful activity to competent
                  authorities where we detect a breach of this policy.
                </p>
              ),
            },
            {
              id: "reporting",
              heading: "Reporting Abuse",
              body: (
                <p>
                  To report suspected abuse, contact {COMPANY.supportEmail} or use
                  the <Link href="/contact">contact page</Link>. Do not test
                  against live customer funds or data.
                </p>
              ),
            },
            {
              id: "changes",
              heading: "Changes",
              body: (
                <p>
                  We may update this policy from time to time; material changes
                  will be reflected by the &ldquo;Last updated&rdquo; date.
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
