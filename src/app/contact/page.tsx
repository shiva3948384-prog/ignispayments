import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { COMPANY } from "@/lib/company";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Contact & sales",
  description:
    "Contact IgnisPayments for sales, integration help or security reports. Support channels and response expectations, with verified details once confirmed.",
  path: "/contact",
});

export default function ContactPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Contact"
          title="Get in touch"
          lead="Questions about integrating, pricing or a specific payment? Reach out through the channel that fits. Verified contact details are published below as they are confirmed."
        />

        <section className="section container">
          <h2 className="sr-only">Ways to reach us</h2>
          <div className="grid-3">
            <div className="card">
              <h3 className="card-title">Technical support</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Integration questions, webhook debugging and account issues.
              </p>
              <p className="mono small">{COMPANY.supportEmail}</p>
            </div>
            <div className="card">
              <h3 className="card-title">Business &amp; sales</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Volume, custom settlement or additional currencies.
              </p>
              <p className="mono small">{COMPANY.contactEmail}</p>
            </div>
            <div className="card">
              <h3 className="card-title">Security reports</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Report vulnerabilities privately — never against live funds or
                data.
              </p>
              <p className="mono small">{COMPANY.supportEmail}</p>
            </div>
          </div>

          <div className="review-banner" style={{ marginTop: 20 }}>
            <b>Pending verification.</b> The channels above are placeholders. We do
            not publish unverified email addresses or phone numbers. Confirmed
            details replace them once checked, and the{" "}
            <Link href="/support">support center</Link> has answers you can use
            right away.
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Before you write</h2>
            <p>These answers cover most messages.</p>
          </div>
          <div className="grid-2">
            <div className="prose">
              <h3>My webhook is not arriving</h3>
              <p>
                Check the delivery history in your dashboard. A callback URL must
                be public HTTPS and return 2xx. Delivery is retried automatically
                up to 8 times, and you can resend a specific webhook from the API.
              </p>
              <h3>My payment is still pending</h3>
              <p>
                Pending usually means the transaction is below the required
                confirmations. The checkout shows live status as confirmations
                accumulate.
              </p>
            </div>
            <div className="prose">
              <h3>I want to change my payout address</h3>
              <p>
                Payout addresses are managed in the dashboard. Auto-withdraw stays
                off until a BEP20 address is set.
              </p>
              <h3>How do refunds work?</h3>
              <p>
                Refunds are USDT-BEP20 payouts back to a buyer address you
                supply. See the <Link href="/refund-policy">refund policy</Link>{" "}
                and the <Link href="/docs#refunds">refund API</Link>.
              </p>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
