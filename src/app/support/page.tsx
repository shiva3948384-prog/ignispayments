import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { HelpCenter } from "./help-center";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Help center & support",
  description:
    "IgnisPayments help center: searchable articles on payments, settlement, webhooks, refunds and account security, plus the channels to reach us.",
  path: "/support",
});

export default function SupportPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Support"
          title="Help center"
          lead="Search the answers merchants ask for most — payments, settlement, webhooks, refunds and account security."
        />

        <section className="section container">
          <HelpCenter />
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Still stuck?</h2>
          </div>
          <div className="grid-3">
            <Link className="card" href="/contact">
              <h3 className="card-title">Contact us</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Reach the team for integration or account help.
              </p>
            </Link>
            <Link className="card" href="/docs">
              <h3 className="card-title">API reference</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Endpoint schemas, statuses and signing examples.
              </p>
            </Link>
            <Link className="card" href="/status">
              <h3 className="card-title">Service status</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Check whether an outage is already known.
              </p>
            </Link>
          </div>
          <p className="muted small" style={{ marginTop: 16 }}>
            We do not publish guaranteed response times. Messages are answered as
            quickly as possible.
          </p>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
