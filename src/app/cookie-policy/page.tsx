import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { LegalDoc } from "@/components/content";

export const metadata: Metadata = {
  title: "Cookie Policy",
  description:
    "IgnisPayments uses only strictly necessary cookies for sessions and form security — no advertising or third-party tracking cookies.",
  alternates: { canonical: "/cookie-policy" },
  // Unreviewed legal draft: keep it out of the index until legal sign-off.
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
              id: "what",
              heading: "What cookies are",
              body: (
                <p>
                  Cookies are small text files a site stores in your browser. We
                  use them only to keep you signed in and to protect forms — not
                  for advertising or cross-site tracking.
                </p>
              ),
            },
            {
              id: "necessary",
              heading: "Strictly necessary cookies",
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
                          Non-sensitive hint so static pages can choose nav
                          buttons. Grants no access.
                        </td>
                        <td>First-party</td>
                      </tr>
                      <tr>
                        <td>
                          <code className="mono">cp_admin</code>
                        </td>
                        <td>Signed operator console session (HTTP-only).</td>
                        <td>First-party</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ),
            },
            {
              id: "no-tracking",
              heading: "No tracking or advertising cookies",
              body: (
                <p>
                  We do not set analytics, advertising or third-party tracking
                  cookies, and we do not embed third-party trackers.
                </p>
              ),
            },
            {
              id: "managing",
              heading: "Managing cookies",
              body: (
                <p>
                  You can clear or block cookies in your browser, but blocking the
                  strictly necessary cookies above will sign you out and may stop
                  forms from working.
                </p>
              ),
            },
            {
              id: "privacy",
              heading: "More information",
              body: (
                <p>
                  See the <Link href="/privacy-policy">privacy policy</Link> for how
                  we handle personal data.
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
