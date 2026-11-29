import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How IgnisPayments collects, uses, stores and protects personal and transactional data, how long we keep it, your privacy rights and how to reach us.",
  alternates: { canonical: "/privacy-policy" },
  // Kept out of the search index until the policy set is reviewed by counsel.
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
              heading: "Who We Are",
              body: (
                <p>
                  IgnisPayments (&ldquo;IgnisPayments&rdquo;, &ldquo;we&rdquo;,
                  &ldquo;us&rdquo;, &ldquo;our&rdquo;) operates the custodial
                  cryptocurrency payment gateway available at{" "}
                  <Link href="/">ignispayments.in</Link>. The Service is operated
                  by {COMPANY.legalName} from {COMPANY.registeredAddress} and is
                  governed by the laws of {COMPANY.governingLaw}. For privacy
                  matters, contact {COMPANY.supportEmail} or use our{" "}
                  <Link href="/contact">contact page</Link>.
                </p>
              ),
            },
            {
              id: "data-we-collect",
              heading: "Data We Collect",
              body: (
                <ul>
                  <li>
                    <b>Account data</b> &mdash; email address, hashed password,
                    optional display name, account status and verification records.
                  </li>
                  <li>
                    <b>API &amp; usage logs</b> &mdash; hashed API keys (
                    <code className="mono">igp_live_...</code>) and last-used
                    timestamps, request metadata, rate-limit counters and webhook
                    delivery records.
                  </li>
                  <li>
                    <b>Transactional &amp; blockchain data</b> &mdash; invoices,
                    amounts, currencies, blockchain addresses, transaction ids and
                    settlement and refund records.
                  </li>
                  <li>
                    <b>Technical security data</b> &mdash; IP address, device and
                    browser headers, and security-event logs used to detect abuse
                    and protect the Service.
                  </li>
                </ul>
              ),
            },
            {
              id: "how-we-use",
              heading: "How We Use Data",
              body: (
                <ul>
                  <li>
                    Provide the gateway: create invoices, detect on-chain
                    payments, settle in USDT-BEP20, and process withdrawals and
                    refunds.
                  </li>
                  <li>
                    Secure the Service: authenticate requests, enforce rate
                    limits, prevent fraud and abuse, and investigate incidents.
                  </li>
                  <li>
                    Support you and comply with applicable legal, tax and
                    anti-money-laundering obligations.
                  </li>
                </ul>
              ),
            },
            {
              id: "legal-basis",
              heading: "Legal Bases",
              body: (
                <p>
                  Where a legal basis is required, we process personal data on the
                  basis of (a) performance of our contract with you, (b) our
                  legitimate interests in operating and securing the Service, (c)
                  compliance with legal obligations, and (d) consent where we
                  specifically ask for it.
                </p>
              ),
            },
            {
              id: "sharing",
              heading: "Sharing",
              body: (
                <p>
                  We share data only with service providers necessary to run the
                  platform (hosting, database, email delivery, blockchain data
                  providers and compliance tools) and with authorities where
                  required by law. We do not sell personal data, and we do not use
                  third-party advertising or cross-site tracking.
                </p>
              ),
            },
            {
              id: "retention",
              heading: "Data Retention",
              body: (
                <p>
                  We retain account and transactional records for the duration of
                  your active account and for <b>five (5) years</b> thereafter, or
                  for such longer period as required by applicable financial, tax,
                  anti-money-laundering or audit laws. Security logs are retained
                  only as long as necessary to detect and investigate abuse.
                </p>
              ),
            },
            {
              id: "security",
              heading: "Security",
              body: (
                <p>
                  We use hashed passwords and API keys, HMAC-SHA256-signed
                  webhooks, HTTP-only session cookies, strict security headers,
                  access controls and rate limiting (1,200 requests per minute). No
                  method of transmission or storage is perfectly secure, so we
                  cannot guarantee absolute security. See the{" "}
                  <Link href="/security">security page</Link>.
                </p>
              ),
            },
            {
              id: "your-rights",
              heading: "Your Rights",
              body: (
                <p>
                  Subject to applicable law, you may request access to, correction
                  of, or deletion of your personal data, and may object to or
                  restrict certain processing. To exercise these rights, contact{" "}
                  {COMPANY.supportEmail} or use our{" "}
                  <Link href="/contact">contact page</Link>. We may need to verify
                  your identity before acting on a request.
                </p>
              ),
            },
            {
              id: "grievance",
              heading: "Grievance Officer / Data Protection Contact",
              body: (
                <p>
                  For data-access, correction or deletion requests, or any privacy
                  grievance, contact our Grievance Officer at{" "}
                  {COMPANY.supportEmail}. We aim to respond within a reasonable
                  period and in any event within the timeframe required by
                  applicable law.
                </p>
              ),
            },
            {
              id: "cookies",
              heading: "Cookies",
              body: (
                <p>
                  We use only strictly necessary first-party cookies to keep you
                  signed in and to secure forms. See our{" "}
                  <Link href="/cookie-policy">Cookie Policy</Link>.
                </p>
              ),
            },
            {
              id: "children",
              heading: "Children",
              body: (
                <p>
                  The Service is not directed to persons under 18, and we do not
                  knowingly collect data from them.
                </p>
              ),
            },
            {
              id: "changes",
              heading: "Changes",
              body: (
                <p>
                  We may update this policy from time to time. Material changes
                  will be reflected by the &ldquo;Last updated&rdquo; date above.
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
