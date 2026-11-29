import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Integration options",
  description:
    "Integrate IgnisPayments via a REST API, a hosted checkout, reusable payment links or signed webhooks — from any stack that can make an HTTPS request.",
  path: "/integrations",
});

const METHODS = [
  {
    title: "REST API",
    body: "Create payments from your backend with one JSON POST. Language-agnostic — anything that can send HTTPS works.",
    href: "/docs#create-payment",
    cta: "Create a payment",
  },
  {
    title: "Hosted checkout",
    body: "Redirect the buyer to a branded payment page with a live QR code and real-time status. No checkout UI to build.",
    href: "/docs#statuses",
    cta: "Checkout statuses",
  },
  {
    title: "Payment links",
    body: "Create a reusable hosted link for a fixed amount and share it anywhere — great for invoices, DMs and social selling.",
    href: "/docs#payment-links",
    cta: "Payment links",
  },
  {
    title: "Signed webhooks",
    body: "Receive an HMAC-SHA256-signed IPN the moment a payment confirms, with automatic retries and delivery history.",
    href: "/docs#webhooks",
    cta: "Webhook setup",
  },
];

export default function IntegrationsPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Integrations"
          title="Add crypto checkout in an afternoon"
          lead="IgnisPayments is a plain REST API with a hosted checkout and signed webhooks. There is no SDK to install and no per-chain code to maintain."
        />

        <section className="section container">
          <h2 className="sr-only">Supported platforms and methods</h2>
          <div className="grid-2">
            {METHODS.map((m) => (
              <div className="card" key={m.title}>
                <h3 className="card-title">{m.title}</h3>
                <p className="muted" style={{ lineHeight: 1.7 }}>
                  {m.body}
                </p>
                <Link className="btn btn-sm" href={m.href} style={{ marginTop: 12 }}>
                  {m.cta}
                </Link>
              </div>
            ))}
          </div>
        </section>

        <section className="section container">
          <div className="dev-grid">
            <div className="dev-copy">
              <span className="eyebrow">Example</span>
              <h2>One request to start</h2>
              <p>
                Authenticate with your key, POST a USD price, and send the buyer
                to the returned <code className="mono">invoice_url</code>. Order
                codes are unique per merchant, so a repeated{" "}
                <code className="mono">order_id</code> cannot create a duplicate
                charge.
              </p>
              <ul className="dev-list">
                <li>No SDK, no build step — plain JSON over HTTPS</li>
                <li>Server-to-server; your secret never reaches the browser</li>
                <li>Same request shape for every one of the 18 coins</li>
              </ul>
              <Link className="btn btn-primary btn-sm" href="/docs">
                Full API reference
              </Link>
            </div>

            <div className="codeblock" style={{ marginTop: 0 }}>
              <div className="codeblock-head">
                <span className="dots">
                  <i />
                  <i />
                  <i />
                </span>
                create-payment.sh
              </div>
              <pre>
                <span className="tok-cmd">curl</span>{" "}
                <span className="tok-flag">-X POST</span> \{"\n"}
                {"  "}https://ignispayments.in/api/v1/payment \{"\n"}
                {"  "}
                <span className="tok-flag">-H</span>{" "}
                <span className="tok-str">
                  &quot;Authorization: Bearer igp_live_...&quot;
                </span>{" "}
                \{"\n"}
                {"  "}
                <span className="tok-flag">-H</span>{" "}
                <span className="tok-str">&quot;Content-Type: application/json&quot;</span> \{"\n"}
                {"  "}
                <span className="tok-flag">-d</span>{" "}
                <span className="tok-str">
                  &apos;{`{ "price_amount": 49.99, "price_currency": "usd" }`}&apos;
                </span>
              </pre>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Works with your stack</h2>
            <p>
              Because the integration surface is a REST call plus a webhook
              handler, it fits any backend. We do not publish a list of
              pre-built plugins we have not shipped.
            </p>
          </div>
          <div className="chip-row">
            {[
              "Node.js",
              "Python",
              "PHP",
              "Go",
              "Ruby",
              "Java",
              ".NET",
              "Any HTTP client",
            ].map((s) => (
              <span className="chip" key={s}>
                {s}
              </span>
            ))}
          </div>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Start integrating</h2>
            <p>Get an API key and make a test payment end to end.</p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/signup">
                Get your API key
              </Link>
              <Link className="btn btn-lg" href="/docs">
                Read the docs
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
