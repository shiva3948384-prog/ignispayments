import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";

export const metadata: Metadata = {
  title: "Cookie Policy",
  description:
    "IgnisPayments uses only strictly necessary first-party cookies for sessions and form security — no advertising or third-party tracking cookies.",
  alternates: { canonical: "/cookie-policy" },
  // Kept out of the search index until the policy set is reviewed by counsel.
  robots: { index: false, follow: true },
};

export default function CookiePolicyPage() {
  return (
    <>
      <SiteNav />
      <main>
        <LegalDoc
          category="Legal"
          title="Cookie Policy"
          updated="28 November 2026"
          intro="What cookies IgnisPayments sets, and why."
          sections={[
            {
              id: "overview",
              heading: "Overview",
              body: (
                <p>
                  Cookies are small text files stored in your browser.
                  IgnisPayments uses only <b>strictly necessary first-party
                  cookies</b> to keep you signed in and to protect forms. We do not
                  use advertising, analytics or cross-site tracking cookies.
                </p>
              ),
            },
            {
              id: "necessary",
              heading: "Strictly Necessary Cookies",
              body: (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Cookie</th>
                        <th>Purpose</th>
                        <th>Type</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>
                          <code className="mono">cp_session</code>
                        </td>
                        <td>Signed merchant session (HTTP-only).</td>
                        <td>First-party</td>
                      </tr>
                      <tr>
                        <td>
                          <code className="mono">cp_signed_in</code>
                        </td>
                        <td>
                          Non-sensitive hint so static pages can choose navigation
                          buttons. Grants no access.
                        </td>
                        <td>First-party</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ),
            },
            {
              id: "no-tracking",
              heading: "No Third-Party Advertising or Analytics",
              body: (
                <p>
                  We do not set third-party advertising, analytics or tracking
                  cookies, and we do not embed third-party trackers.
                </p>
              ),
            },
            {
              id: "managing",
              heading: "Managing Cookies",
              body: (
                <p>
                  You can clear or block cookies in your browser. Blocking the
                  strictly necessary cookies above will sign you out and may
                  prevent forms from working.
                </p>
              ),
            },
            {
              id: "privacy",
              heading: "More Information",
              body: (
                <p>
                  See the <Link href="/privacy-policy">Privacy Policy</Link> for
                  how we handle personal data.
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
