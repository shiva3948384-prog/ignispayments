import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { INSUFFICIENT_DATA } from "@/lib/company";
import { StatusBoard } from "./status-client";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "System status",
  description:
    "Live status of IgnisPayments services — public API, database, checkout and webhook delivery — from real health probes, with no fabricated uptime.",
  path: "/status",
});

export default function StatusPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Status"
          title="Service status"
          lead="This board reports what our public probes actually return right now. It does not display a historical uptime percentage, because no uptime monitoring has been recorded yet."
        />

        <section className="section container">
          <StatusBoard />
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Historical availability</h2>
          </div>
          <div className="prose">
            <p className="muted">{INSUFFICIENT_DATA}</p>
            <p>
              Incident history and maintenance notices will appear here once a
              monitoring source is connected and has logged enough data. Until
              then, this page intentionally shows nothing rather than an invented
              figure.
            </p>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Incident reporting</h2>
          </div>
          <div className="prose">
            <p>
              To report a suspected outage or security issue, use the{" "}
              <Link href="/contact">contact page</Link>. Do not test against live
              customer funds or data.
            </p>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
