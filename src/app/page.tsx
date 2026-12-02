import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { JsonLd } from "@/components/json-ld";
import { paymentCurrencies } from "@/lib/currencies";
import {
  CROSS_CHAIN_SYMBOL_COUNT,
  CROSS_CHAIN_COUNT,
} from "@/lib/swap/catalogue";
import { SITE, SITE_URL } from "@/lib/seo";
import { pageMetadata } from "@/lib/metadata";
import { Icon, BrandMark, type IconName } from "@/components/icons";
import { CoinGlyph, hasCoinGlyph } from "@/components/coin-glyphs";

// The homepage is the canonical landing URL and keeps the site-wide default
// title (no ` · Brand` suffix) while getting its own social card.
export const metadata = pageMetadata({
  title: "IgnisPayments — Crypto Payment Gateway | USDT & 18 Native Coins",
  absoluteTitle: true,
  description: SITE.description,
  path: "/",
  ogTitle: `IgnisPayments — 18 native coins + ${CROSS_CHAIN_SYMBOL_COUNT} catalogue assets`,
});

// Visible Q&A copy. The same strings feed the FAQPage structured data below, so
// what a crawler reads always matches what a visitor sees.
const FAQS: { q: string; a: string }[] = [
  {
    q: "What is IgnisPayments?",
    a: "IgnisPayments is a custodial crypto payment gateway. You create a payment with one REST API call; your customer pays in the coin they already hold, and the amount is credited to you in USDT on BNB Smart Chain (BEP20).",
  },
  {
    q: "Which cryptocurrencies can my customers pay with?",
    a: `18 native assets across major networks — including BTC, ETH, USDT, USDC, SOL, BNB, TRX, TON, DOGE, LTC, BCH, AVAX, POL, DAI and LINK — plus ${CROSS_CHAIN_SYMBOL_COUNT} assets listed in our active cross-chain catalogue. Cross-chain checkout for those catalogue assets is being enabled; they are not advertised as accepted until it is live.`,
  },
  {
    q: "What fees does IgnisPayments charge?",
    a: "A flat $0.01 network (gas) fee is added to each payment, plus a 0.5% swap fee when the coin paid is converted to USDT. Paying directly in USDT-BEP20 carries no swap fee. A 5% gateway commission applies when you withdraw.",
  },
  {
    q: "How and when do I receive my money?",
    a: "Your balance is credited in USDT-BEP20 and can be withdrawn instantly to any BEP20 wallet — the on-chain transaction id appears the moment it is sent. Turn on auto-payout and your whole balance is sent automatically as soon as it clears the $1 minimum.",
  },
  {
    q: "Do I need to run a node or manage wallets?",
    a: "No. IgnisPayments issues a fresh deposit address for every payment, watches the chain for confirmations and delivers an HMAC-signed webhook the moment the payment is confirmed.",
  },
  {
    q: "How does the API authenticate and what are the rate limits?",
    a: "Every request uses a single bearer API key (igp_live_…) from your dashboard. Each key can send up to 1,200 requests per minute, and the REST API speaks plain JSON.",
  },
  {
    q: "Is there a minimum payment amount?",
    a: "Payments are priced in USD from your dashboard. Because the $0.01 gas fee is fixed, invoices can be as small as $0.10 — though the $1 minimum applies to withdrawals.",
  },
  {
    q: "Why choose IgnisPayments as a crypto payment gateway?",
    a: `IgnisPayments combines one REST API, 18 native coins, ${CROSS_CHAIN_SYMBOL_COUNT} catalogue assets through cross-chain routing, USDT-BEP20 settlement and low, predictable fees — a flat $0.01 network fee plus a 0.5% swap fee — with instant on-chain withdrawals. Merchants integrate in minutes and never run a node or manage wallets.`,
  },
  {
    q: "How does IgnisPayments compare with other crypto payment gateways?",
    a: `Instead of a percentage of every sale, IgnisPayments charges a flat $0.01 network fee per payment and a 0.5% swap fee only when a coin is converted to USDT. It accepts 18 native assets, lists ${CROSS_CHAIN_SYMBOL_COUNT} more in our cross-chain catalogue, settles every native invoice in USDT-BEP20, and exposes a single JSON endpoint with HMAC-signed webhooks.`,
  },
];

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  {
    icon: "code",
    title: "One API, any coin",
    body: "A single REST endpoint creates a payment. Buyers pay in BTC, ETH, USDT, USDC, SOL and more — you settle in USDT.",
  },
  {
    icon: "bolt",
    title: "Instant webhooks",
    body: "HMAC-signed callbacks fire the moment a payment confirms — plug it straight into your order system.",
  },
  {
    icon: "receipt",
    title: "Hosted checkout",
    body: "Send buyers to a clean payment page with a live QR code and real-time status. Your order code, your success URL.",
  },
  {
    icon: "key",
    title: "Merchant API key",
    body: "One secure key per account. Regenerate and revoke anytime from the dashboard.",
  },
  {
    icon: "shield",
    title: "Instant withdrawals",
    body: "Every deposit is credited in USDT. Withdraw instantly to any BEP20 wallet and get the on-chain transaction id right away.",
  },
  {
    icon: "globe",
    title: "Flat, predictable fees",
    body: "A flat $0.01 network fee plus a 0.5% swap fee, charged in the buyer's coin. No surprises.",
  },
];

const TRUST = [
  { icon: "shield" as IconName, label: "18 native assets", note: "Direct settlement" },
  { icon: "globe" as IconName, label: `${CROSS_CHAIN_SYMBOL_COUNT} catalogue assets`, note: "Cross-chain routing" },
  { icon: "webhook" as IconName, label: "Signed webhooks", note: "HMAC-SHA256 IPN" },
  { icon: "bolt" as IconName, label: "3s chain checks", note: "Real-time status" },
];

const PREVIEW_PAYMENTS = [
  { sym: "btc", net: "Bitcoin", amount: "0.00042", status: "finished", cls: "badge badge-live" },
  { sym: "usdt", net: "BEP20", amount: "49.99", status: "finished", cls: "badge badge-live" },
  { sym: "eth", net: "Ethereum", amount: "0.0184", status: "confirming", cls: "badge" },
  { sym: "sol", net: "Solana", amount: "0.352", status: "overpaid", cls: "badge badge-warn" },
];

const PREVIEW_NAV: { icon: IconName; label: string; active?: boolean }[] = [
  { icon: "grid", label: "Overview", active: true },
  { icon: "receipt", label: "Payments" },
  { icon: "wallet", label: "Wallets" },
  { icon: "sweep", label: "Withdrawals" },
  { icon: "key", label: "API key" },
];

function ProductPreview() {
  return (
    <div className="app-window" aria-hidden>
      <div className="app-window-bar">
        <span className="dots">
          <i style={{ background: "#ff5f57" }} />
          <i style={{ background: "#febc2e" }} />
          <i style={{ background: "#28c840" }} />
        </span>
        <span className="app-url">
          <Icon name="lock" size={12} />
          ignispayments.in/dashboard
        </span>
      </div>

      <div className="app-body">
        <aside className="app-side">
          <span className="app-brand">
            <BrandMark size={28} />
            IgnisPayments
          </span>
          {PREVIEW_NAV.map((n) => (
            <span key={n.label} className={`app-nav${n.active ? " active" : ""}`}>
              <Icon name={n.icon} size={15} />
              {n.label}
            </span>
          ))}
        </aside>

        <div className="app-main">
          <div className="app-stats">
            <div className="app-stat">
              <span className="app-stat-l">
                <Icon name="wallet" size={13} /> Balance
              </span>
              <span className="app-stat-n">$12,480.55</span>
            </div>
            <div className="app-stat">
              <span className="app-stat-l">
                <Icon name="receipt" size={13} /> Payments
              </span>
              <span className="app-stat-n">1,204</span>
            </div>
            <div className="app-stat">
              <span className="app-stat-l">
                <Icon name="shield" size={13} /> Settled
              </span>
              <span className="app-stat-n">98.6%</span>
            </div>
          </div>

          <div className="app-chart">
            <div className="app-chart-head">
              <span>Volume · 7 days</span>
              <span className="app-chart-up">
                <Icon name="arrowUpRight" size={13} /> +18.2%
              </span>
            </div>
            <svg viewBox="0 0 320 84" preserveAspectRatio="none" className="app-chart-svg">
              <defs>
                <linearGradient id="cpAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#7c3aed" stopOpacity="0.34" />
                  <stop offset="1" stopColor="#7c3aed" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M0 66 L40 58 L80 62 L120 40 L160 46 L200 26 L240 32 L280 14 L320 20 L320 84 L0 84 Z"
                fill="url(#cpAreaGrad)"
              />
              <path
                d="M0 66 L40 58 L80 62 L120 40 L160 46 L200 26 L240 32 L280 14 L320 20"
                fill="none"
                stroke="#7c3aed"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </div>

          <div className="app-rows">
            {PREVIEW_PAYMENTS.map((p) => (
              <div className="app-row" key={`${p.sym}-${p.amount}`}>
                <CoinGlyph logo={`/coins/${p.sym}.svg`} size={22} />
                <div className="app-row-meta">
                  <span className="app-row-sym">{p.sym.toUpperCase()}</span>
                  <span className="app-row-net">{p.net}</span>
                </div>
                <span className="app-row-amt">{p.amount}</span>
                <span className={p.cls}>{p.status}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function CodeSample() {
  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span className="dots">
          <i style={{ background: "#ff5f57" }} />
          <i style={{ background: "#febc2e" }} />
          <i style={{ background: "#28c840" }} />
        </span>
        POST /api/v1/payment
      </div>
      <pre>
        <span className="tok-cmd">curl</span> https://ignispayments.in/api/v1/payment \{"\n"}
        {"  "}<span className="tok-flag">-H</span> <span className="tok-str">"Authorization: Bearer igp_live_..."</span> \{"\n"}
        {"  "}<span className="tok-flag">-d</span> <span className="tok-str">{"'{"}</span>{"\n"}
        {"      "}<span className="tok-key">"amount"</span>: <span className="tok-num">49.99</span>,{"\n"}
        {"      "}<span className="tok-key">"currency"</span>: <span className="tok-str">"USDT"</span>,{"\n"}
        {"      "}<span className="tok-key">"network"</span>: <span className="tok-str">"BEP20"</span>,{"\n"}
        {"      "}<span className="tok-key">"order_id"</span>: <span className="tok-str">"ORD-1042"</span>,{"\n"}
        {"      "}<span className="tok-key">"callback_url"</span>: <span className="tok-str">"https://shop.io/ipn"</span>{"\n"}
        {"  "}<span className="tok-str">{"'}"}</span>
      </pre>
    </div>
  );
}

export default async function LandingPage() {
  const coins = paymentCurrencies();

  // Page-scoped structured data: the product itself plus the FAQ block, so
  // Google can show rich results for both.
  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: SITE.name,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        url: SITE_URL,
        image: `${SITE_URL}${SITE.ogImage}`,
        description: SITE.description,
        provider: { "@id": `${SITE_URL}/#organization` },
        isPartOf: { "@id": `${SITE_URL}/#website` },
        featureList: [
          `Accept 18 native cryptocurrencies through one REST API, with ${CROSS_CHAIN_SYMBOL_COUNT} more in our cross-chain catalogue`,
          "Settle every payment in USDT-BEP20",
          "Flat $0.01 network fee per payment",
          "0.5% swap fee, 0% for USDT-BEP20",
          "Instant withdrawals with on-chain transaction id",
          "HMAC-SHA256 signed webhooks",
          "Hosted checkout with live QR code",
        ],
        offers: {
          "@type": "Offer",
          price: "0.01",
          priceCurrency: "USD",
          description: "Flat $0.01 network fee per payment, plus a 0.5% swap fee.",
        },
      },
      {
        "@type": "HowTo",
        "@id": `${SITE_URL}/#howto`,
        name: "How to accept crypto payments with IgnisPayments",
        totalTime: "PT5M",
        step: [
          {
            "@type": "HowToStep",
            position: 1,
            name: "Create a payment",
            text: "POST an amount in USD to the IgnisPayments API. It returns a checkout URL where the buyer picks a coin.",
          },
          {
            "@type": "HowToStep",
            position: 2,
            name: "Customer pays",
            text: "The buyer scans the QR code or opens the hosted checkout and sends the exact amount shown.",
          },
          {
            "@type": "HowToStep",
            position: 3,
            name: "We watch the chain",
            text: "IgnisPayments detects the transaction and tracks confirmations automatically.",
          },
          {
            "@type": "HowToStep",
            position: 4,
            name: "Receive a webhook",
            text: "An HMAC-signed IPN hits your callback URL so you can mark the order paid.",
          },
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_URL}/#faq`,
        mainEntity: FAQS.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      },
    ],
  };

  return (
    <>
      <JsonLd data={schema} />
      <SiteNav />

      <main>
        {/* HERO */}
        <div className="container">
          <section className="hero">
            <span className="pill fade-up">
              <span className="live-dot" />
              Live API · 18 native assets
            </span>

            <h1 className="fade-up d1">
              One API.
              <br />
              <span className="gradient-text">Any coin in.</span>
            </h1>

            <p className="sub fade-up d2">
              Accept BTC, ETH, USDT, USDC, SOL, BNB and more through a single REST
              API. 18 native assets are accepted today; {CROSS_CHAIN_SYMBOL_COUNT}{" "}
              more are in our cross-chain catalogue for cross-chain checkout. You
              settle in USDT-BEP20.
            </p>

            <div className="hero-cta fade-up d3">
              <Link className="btn btn-primary btn-lg" href="/signup">
                Get your API key
                <Icon name="arrowUpRight" size={17} />
              </Link>
              <Link className="btn btn-lg" href="/docs">
                Read the docs
              </Link>
            </div>

            <div className="stats fade-up d4">
              <div className="stat">
                <div className="n gradient-text">{CROSS_CHAIN_SYMBOL_COUNT}</div>
                <div className="l">catalogue assets</div>
              </div>
              <div className="stat">
                <div className="n">1</div>
                <div className="l">endpoint to integrate</div>
              </div>
              <div className="stat">
                <div className="n">8&times;</div>
                <div className="l">webhook auto-retry</div>
              </div>
              <div className="stat">
                <div className="n">Instant</div>
                <div className="l">payouts on request</div>
              </div>
            </div>

            <div className="trust-strip fade-up d5">
              {TRUST.map((t) => (
                <div className="trust-item" key={t.label}>
                  <span className="trust-ico">
                    <Icon name={t.icon} size={17} />
                  </span>
                  <span className="trust-text">
                    <b>{t.label}</b>
                    <small>{t.note}</small>
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* PRODUCT PREVIEW */}
        <div className="container fade-up d5">
          <ProductPreview />
        </div>

        {/* HOW IT WORKS */}
        <section className="section container" id="how">
          <div className="section-head">
            <span className="eyebrow">Integration in minutes</span>
            <h2>From request to payment in four steps</h2>
            <p>
              No wallets to babysit, no per-chain code. Your backend talks to one
              API and receives one webhook.
            </p>
          </div>

          <div className="steps">
            <div className="step">
              <div className="num">1</div>
              <h3>Create a payment</h3>
              <p>POST an amount in USD. We return a checkout URL where the buyer picks a coin; we re-quote it live and show the exact amount + address.</p>
            </div>
            <div className="step">
              <div className="num">2</div>
              <h3>Customer pays</h3>
              <p>Buyer scans the QR or opens the hosted checkout and sends the exact amount.</p>
            </div>
            <div className="step">
              <div className="num">3</div>
              <h3>We watch the chain</h3>
              <p>The gateway detects the transaction and tracks confirmations automatically.</p>
            </div>
            <div className="step">
              <div className="num">4</div>
              <h3>You get a webhook</h3>
              <p>A signed IPN hits your callback URL. Mark the order paid and you are done.</p>
            </div>
          </div>
        </section>

        {/* DEVELOPERS */}
        <section className="section container">
          <div className="dev-grid">
            <div className="dev-copy">
              <span className="eyebrow">For developers</span>
              <h2>Integrate in a single request</h2>
              <p>
                Authenticate with your keys, POST an amount, and you get back a
                deposit address, a QR code and a hosted checkout URL. Everything
                else — chain watching, confirmations and webhooks — is handled
                for you.
              </p>
              <ul className="dev-list">
                <li>
                  <Icon name="check" size={16} />
                  REST + JSON, no SDK required
                </li>
                <li>
                  <Icon name="check" size={16} />
                  Idempotent order codes and references
                </li>
                <li>
                  <Icon name="check" size={16} />
                  One revocable key per account
                </li>
              </ul>
              <Link className="btn btn-primary btn-sm" href="/docs">
                Read the API docs
              </Link>
            </div>
            <CodeSample />
          </div>
        </section>

        {/* FEATURES */}
        <section className="section container" id="features">
          <div className="section-head">
            <span className="eyebrow">Built for merchants</span>
            <h2>Everything a payment gateway should be</h2>
          </div>
          <div className="grid-3">
            {FEATURES.map((f) => (
              <div className="feature" key={f.title}>
                <div className="ico">
                  <Icon name={f.icon} size={20} />
                </div>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* COINS */}
        <section className="section container" id="coins">
          <div className="section-head">
            <span className="eyebrow">Supported assets</span>
            <h2>Cross-chain in, USDT out</h2>
            <p>
              Buyers pay in the coin they already hold. Every invoice is credited
              to the merchant in USDT on BNB Smart Chain (BEP20).
            </p>
          </div>
          <div className="coins">
            {coins.map((c) => (
              <div className="coin" key={c.id}>
                <div className="avatar">
                  {hasCoinGlyph(c.logo) ? (
                    <CoinGlyph logo={c.logo} size={36} />
                  ) : (
                    <span style={{ background: c.color }}>{c.symbol.slice(0, 1)}</span>
                  )}
                </div>
                <div className="meta">
                  <div className="sym">{c.symbol}</div>
                  <div className="net">{c.network}</div>
                </div>
              </div>
            ))}
          </div>
          <p className="muted" style={{ marginTop: 18 }}>
            Plus <b>{CROSS_CHAIN_SYMBOL_COUNT}</b> assets in our cross-chain catalogue
            ({CROSS_CHAIN_COUNT} asset/network pairs), being enabled for cross-chain
            checkout.{" "}
            <Link href="/currencies#cross-chain">See the full catalogue →</Link>
          </p>
        </section>

        {/* FAQ */}
        <section className="section container" id="faq">
          <div className="section-head">
            <span className="eyebrow">Frequently asked</span>
            <h2>Crypto payments, answered</h2>
            <p>
              Everything merchants ask before switching to IgnisPayments — the
              same answers search engines and AI assistants read.
            </p>
          </div>
          <div className="faq-list">
            {FAQS.map((f) => (
              <details className="faq-item" key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="section container">
          <div className="cta-band">
            <h2>Start accepting USDT today</h2>
            <p>
              Create a merchant account and get your live API key in seconds.
              No sales calls, no gatekeepers.
            </p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/signup">
                Create merchant account
              </Link>
              <Link className="btn btn-lg" href="/docs">
                Explore the API
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
