import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { COMPANY } from "@/lib/company";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Custodial crypto payment gateway",
  description:
    "IgnisPayments is a custodial crypto payment gateway: accept 18 coins through one REST API and settle every invoice in USDT-BEP20.",
  path: "/about",
});

export default function AboutPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="About"
          title="A payment gateway built to be understood"
          lead="IgnisPayments helps online businesses accept crypto without running a node, managing wallets, or integrating each chain separately. One REST API, 18 supported coins, and settlement in USDT-BEP20."
        />

        <section className="section container">
          <div className="grid-2">
            <div className="prose">
              <h2 style={{ marginTop: 0 }}>What IgnisPayments is</h2>
              <p>
                IgnisPayments is a custodial crypto payment gateway. You price an
                invoice in USD from your backend; we return a hosted checkout where
                your customer pays in the coin they already hold. We detect the
                deposit on-chain, track confirmations, and credit your merchant
                balance in <b>USDT on BNB Smart Chain (BEP20)</b>.
              </p>
              <p>
                You withdraw the balance on demand, or enable auto-withdraw to a
                saved address. Every processed withdrawal returns an on-chain
                transaction id you can verify on a block explorer.
              </p>
            </div>

            <div className="prose">
              <h2 style={{ marginTop: 0 }}>Who it is for</h2>
              <p>
                Developers and operators who want crypto checkout without custody
                complexity: e-commerce stores, SaaS products, digital-goods
                sellers, and any backend that can make an HTTPS request and receive
                a webhook.
              </p>
              <p>
                You do not need to run a node, hold per-chain software, or build a
                checkout UI. If you can POST JSON, you can accept crypto.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>How it works</h2>
          </div>
          <div className="steps">
            <div className="step">
              <div className="num">1</div>
              <h3>Create a payment</h3>
              <p>
                POST a USD amount to one endpoint. We return a checkout URL and a
                fresh deposit address.
              </p>
            </div>
            <div className="step">
              <div className="num">2</div>
              <h3>Customer pays</h3>
              <p>
                The buyer picks a coin on the hosted checkout, sees a live quote,
                and sends the exact amount.
              </p>
            </div>
            <div className="step">
              <div className="num">3</div>
              <h3>We watch the chain</h3>
              <p>
                The gateway detects the transaction and tracks confirmations until
                the payment is final.
              </p>
            </div>
            <div className="step">
              <div className="num">4</div>
              <h3>You settle in USDT</h3>
              <p>
                Your balance is credited in USDT-BEP20 and a signed webhook tells
                your system the order is paid.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>What we hold ourselves to</h2>
            <p>
              Trust should come from verifiable behaviour, not slogans.
            </p>
          </div>
          <div className="grid-3">
            <div className="feature">
              <h3>Transparent fees</h3>
              <p>
                A flat $0.01 network fee per payment, a 0.5% swap fee only when a
                coin is converted (0% for USDT-BEP20), and a 5% withdrawal
                commission. See the{" "}
                <Link href="/pricing">pricing page</Link>.
              </p>
            </div>
            <div className="feature">
              <h3>No invented numbers</h3>
              <p>
                We do not publish fake merchant counts, transaction volumes,
                testimonials, certifications, or uptime figures.
              </p>
            </div>
            <div className="feature">
              <h3>Documented behaviour</h3>
              <p>
                Fees, statuses, webhook signing and error codes are documented in
                the <Link href="/docs">API reference</Link>.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Company information</h2>
            <p>
              These details are being verified and will be published once
              confirmed.
            </p>
          </div>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                <tr>
                  <th style={{ width: 220 }}>Legal entity</th>
                  <td>{COMPANY.legalName}</td>
                </tr>
                <tr>
                  <th>Registered address</th>
                  <td>{COMPANY.registeredAddress}</td>
                </tr>
                <tr>
                  <th>Governing jurisdiction</th>
                  <td>{COMPANY.governingLaw}</td>
                </tr>
                <tr>
                  <th>Support</th>
                  <td>{COMPANY.supportEmail}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="review-banner" style={{ marginTop: 20 }}>
            <b>Pending verification.</b> We do not publish unverified company,
            registration, or contact details. The bracketed values above are
            placeholders and will be replaced with confirmed information.
          </div>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Try it with one request</h2>
            <p>Create a merchant account and make your first payment in minutes.</p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/signup">
                Create merchant account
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
