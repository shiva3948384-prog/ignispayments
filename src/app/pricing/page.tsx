import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { JsonLd } from "@/components/json-ld";
import { SITE_URL } from "@/lib/seo";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Pricing — $0.01 flat fee + 0.5% swap",
  description:
    "Transparent pricing: a flat $0.01 fee per payment, a 0.5% swap fee (0% for USDT-BEP20) and a 5% commission on withdrawals.",
  path: "/pricing",
});

const FAQ = [
  {
    q: "Is there a monthly or setup fee?",
    a: "No. IgnisPayments charges no monthly, setup or minimum-volume fee. You pay a flat $0.01 network fee per payment, a 0.5% swap fee only when a paid coin is converted to USDT, and a 5% commission only when you withdraw.",
  },
  {
    q: "Who pays the network and swap fees?",
    a: "The buyer. When you list a price in USD, the checkout adds the flat $0.01 network (gas) fee and the swap fee to the amount the buyer sends, in the coin they pay with. Your list price is what gets credited to you.",
  },
  {
    q: "When is the swap fee 0%?",
    a: "When the buyer pays in USDT-BEP20 — the settlement coin — there is nothing to convert, so the 0.5% swap fee is waived. USDT-BEP20 invoices only carry the $0.01 network fee.",
  },
  {
    q: "How is the 5% withdrawal commission calculated?",
    a: "It is charged on the amount you withdraw, at withdrawal time. Requesting $100 sends $95 to your address and keeps $5 as the gateway commission. Approved commission-free accounts pay 0%.",
  },
  {
    q: "What are the minimum amounts?",
    a: "Three different minimums apply. The minimum invoice (payment) is $0.10 — that is the smallest amount a buyer can be asked to send. The minimum withdrawal (payout) is $1, and the minimum automatic sweep is $1, so small balances are not moved on their own. Each coin also has its own network-level minimum: the /min-amount API endpoint returns the exact amount to request in a given coin, including the $0.01 gas fee and any swap fee. The operator console can force a one-off withdrawal below the $1 payout minimum to rescue a stranded balance.",
  },
];

export default function PricingPage() {
  const schema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${SITE_URL}/pricing#faq`,
    mainEntity: FAQ.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };

  return (
    <>
      <JsonLd data={schema} />
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Pricing"
          title="Low, flat, predictable fees"
          lead="No monthly fees. No setup fees. You pay a flat $0.01 network fee per payment, a 0.5% swap fee only when a coin is converted to USDT, and a 5% commission only when you withdraw."
        >
          <div className="hero-cta">
            <Link className="btn btn-primary" href="/signup">
              Get your API key
            </Link>
            <Link className="btn" href="/docs#sweeping">
              See withdrawal docs
            </Link>
          </div>
        </PageHero>

        <section className="section container">
          <div className="section-head">
            <h2>What you pay</h2>
            <p>
              Every figure below is exactly what the gateway applies at runtime.
              There are no hidden tiers.
            </p>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Fee</th>
                  <th>Amount</th>
                  <th>Charged when</th>
                  <th>Paid by</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <b>Network (gas) fee</b>
                  </td>
                  <td>$0.01 flat</td>
                  <td>Every payment, all 18 coins</td>
                  <td>Buyer</td>
                </tr>
                <tr>
                  <td>
                    <b>Swap fee</b>
                  </td>
                  <td>0.5% <span className="muted small">(50 bps)</span></td>
                  <td>
                    Only when the paid coin is converted to USDT-BEP20
                  </td>
                  <td>Buyer</td>
                </tr>
                <tr>
                  <td>
                    <b>Swap fee — USDT-BEP20</b>
                  </td>
                  <td>
                    <span className="price-yes">0%</span>
                  </td>
                  <td>Settlement coin — nothing to convert</td>
                  <td>—</td>
                </tr>
                <tr>
                  <td>
                    <b>Withdrawal commission</b>
                  </td>
                  <td>5%</td>
                  <td>Only when you cash out; 0% for approved accounts</td>
                  <td>Merchant</td>
                </tr>
                <tr>
                  <td>
                    <b>Monthly / setup fee</b>
                  </td>
                  <td>
                    <span className="price-yes">None</span>
                  </td>
                  <td>—</td>
                  <td>—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Worked examples</h2>
            <p>
              Illustrative only — the exact coin amount is quoted live at checkout
              using the current market price.
            </p>
          </div>

          <div className="grid-2">
            <div className="card">
              <h3 className="card-title">$50 invoice paid in USDT-BEP20</h3>
              <ul className="prose" style={{ paddingLeft: 18 }}>
                <li>List price: $50.00</li>
                <li>Network fee: $0.01</li>
                <li>
                  Swap fee: <span className="price-yes">$0.00</span> (settlement
                  coin)
                </li>
                <li>
                  <b>Buyer sends: $50.01 of USDT-BEP20</b>
                </li>
                <li>Credited to you: $50.00</li>
              </ul>
            </div>

            <div className="card">
              <h3 className="card-title">$50 invoice paid in Bitcoin</h3>
              <ul className="prose" style={{ paddingLeft: 18 }}>
                <li>List price: $50.00</li>
                <li>Network fee: $0.01</li>
                <li>Swap fee: 0.5% × $50 = $0.25</li>
                <li>
                  <b>Buyer sends: $50.26 worth of BTC</b>
                </li>
                <li>Credited to you: $50.00 in USDT-BEP20</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Withdrawing your balance</h2>
            <p>
              Your balance is settled in USDT-BEP20. Withdraw on demand from the
              dashboard, or enable auto-withdraw to a saved address.
            </p>
          </div>

          <div className="grid-3">
            <div className="feature">
              <h3>5% commission</h3>
              <p>
                A flat 5% is taken at withdrawal — the only gateway commission.
                Nothing is deducted per sale beyond the buyer-side network and
                swap fees.
              </p>
            </div>
            <div className="feature">
              <h3>$1 minimum withdrawal</h3>
              <p>
                Withdrawals and automatic sweeps start at $1; the minimum invoice
                is just $0.10. Small balances are never stranded — the operator
                console can force a one-off payout below the minimum.
              </p>
            </div>
            <div className="feature">
              <h3>On-chain txid</h3>
              <p>
                Every processed withdrawal returns the on-chain transaction id so
                you can verify it on BscScan.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Pricing FAQ</h2>
          </div>
          <div className="faq-list">
            {FAQ.map((f) => (
              <details className="faq-item" key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Start for free — pay per payment</h2>
            <p>
              Create a merchant account and get a live API key in seconds. You only
              pay when you take a payment and when you withdraw.
            </p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/signup">
                Create merchant account
              </Link>
              <Link className="btn btn-lg" href="/currencies">
                Supported currencies
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
