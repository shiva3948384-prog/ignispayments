import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { CoinGlyph, hasCoinGlyph } from "@/components/coin-glyphs";
import { CURRENCIES } from "@/lib/currencies";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Supported cryptocurrencies",
  description:
    "The 18 cryptocurrencies IgnisPayments accepts — Bitcoin, Ethereum, USDT, USDC, Solana and more across 10 networks — all settled in USDT-BEP20.",
  path: "/currencies",
});

export default function CurrenciesPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow={`${CURRENCIES.length} assets, one checkout`}
          title="Supported currencies"
          lead="Buyers pay in the coin they already hold. Every invoice is credited to the merchant in USDT on BNB Smart Chain (BEP20)."
        >
          <div className="chip-row">
            <span className="chip">USDT-BEP20 settlement</span>
            <span className="chip">Flat $0.01 network fee</span>
            <span className="chip">0.5% swap fee on converted coins</span>
          </div>
        </PageHero>

        <section className="section container">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Name</th>
                  <th>Network</th>
                  <th>Type</th>
                  <th style={{ textAlign: "right" }}>Min confirmations</th>
                </tr>
              </thead>
              <tbody>
                {CURRENCIES.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span className="row" style={{ gap: 10 }}>
                        <span
                          className="coin-glyph"
                          style={{ width: 28, height: 28, flex: "none" }}
                        >
                          {hasCoinGlyph(c.logo) ? (
                            <CoinGlyph logo={c.logo} size={28} />
                          ) : (
                            <span style={{ background: c.color }}>
                              {c.symbol.slice(0, 1)}
                            </span>
                          )}
                        </span>
                        <span>
                          <b>{c.symbol}</b>
                          <div className="muted small mono">{c.id}</div>
                        </span>
                      </span>
                    </td>
                    <td>{c.name}</td>
                    <td>{c.network}</td>
                    <td>{c.kind === "token" ? "Token" : "Native coin"}</td>
                    <td style={{ textAlign: "right" }}>{c.minConfirmations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="muted small" style={{ marginTop: 14 }}>
            Confirmations shown are the minimum the gateway waits for before
            treating a payment as final. Fetch this list live from{" "}
            <code className="mono">GET /api/v1/currencies</code>.
          </p>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Need a coin that is not listed?</h2>
            <p>
              The currency list is the single source of truth for the API, the
              checkout and the wallet engines. Ask us about additional assets.
            </p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/contact">
                Contact us
              </Link>
              <Link className="btn btn-lg" href="/docs#currencies">
                Currency API
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
