import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { CoinGlyph, hasCoinGlyph } from "@/components/coin-glyphs";
import { CrossChainCatalogue } from "@/components/cross-chain-catalogue";
import { CURRENCIES } from "@/lib/currencies";
import {
  CROSS_CHAIN_ASSETS,
  CROSS_CHAIN_GENERATED_AT,
  CROSS_CHAIN_SYMBOL_COUNT,
  CROSS_CHAIN_NETWORK_COUNT,
} from "@/lib/swap/catalogue";
import { pageMetadata } from "@/lib/metadata";

// Static string (not a template) so the SEO extractor can read it directly.
// `scripts/catalogue-test.ts` asserts these numbers match the committed
// snapshot, so regenerate both together when the catalogue is refreshed.
export const metadata = pageMetadata({
  title: "Supported cryptocurrencies",
  description:
    "18 native assets accepted today, plus 650 cross-chain assets listed in our active cross-chain catalogue across 70 networks. Native payments settle in USDT-BEP20.",
  path: "/currencies",
});

const updated = new Date(CROSS_CHAIN_GENERATED_AT).toISOString().slice(0, 10);

export default function CurrenciesPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow={`${CURRENCIES.length} native + ${CROSS_CHAIN_SYMBOL_COUNT} catalogue`}
          title="Supported currencies"
          lead={`Pay in the coin you already hold. ${CURRENCIES.length} native assets are accepted and settle directly today. A further ${CROSS_CHAIN_SYMBOL_COUNT} assets are listed in our active cross-chain catalogue and are being enabled for cross-chain checkout, converting to USDT on BNB Smart Chain (BEP20).`}
        >
          <div className="chip-row">
            <span className="chip">USDT-BEP20 settlement</span>
            <span className="chip">{CURRENCIES.length} native assets · accepted</span>
            <span className="chip">
              {CROSS_CHAIN_SYMBOL_COUNT} catalogue assets · activation in progress
            </span>
          </div>
        </PageHero>

        <section className="section container">
          <div className="section-head" style={{ marginBottom: 18 }}>
            <span className="eyebrow">Native assets</span>
            <h2>Direct on-chain settlement</h2>
            <p>
              These {CURRENCIES.length} assets are watched, confirmed and credited
              by the gateway itself. No third-party conversion is involved.
            </p>
          </div>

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

        <section className="section container" id="cross-chain">
          <div className="section-head" style={{ marginBottom: 18 }}>
            <span className="eyebrow">Cross-chain catalogue</span>
            <h2>{CROSS_CHAIN_SYMBOL_COUNT} assets in our cross-chain catalogue</h2>
            <p>
              These assets are listed as active in our cross-chain catalogue and
              are being enabled for cross-chain checkout. An asset is accepted
              only once the quote → deposit → USDT-BEP20 settlement path is live
              for it; until then it is catalogue-only and cannot be paid through
              checkout.
            </p>
          </div>

          <div className="chip-row" style={{ marginBottom: 18 }}>
            <span className="chip">{CROSS_CHAIN_ASSETS.length} asset/network pairs</span>
            <span className="chip">{CROSS_CHAIN_NETWORK_COUNT} networks</span>
            <span className="chip">Catalogue updated {updated}</span>
          </div>

          <CrossChainCatalogue assets={CROSS_CHAIN_ASSETS} />

          <p className="muted small" style={{ marginTop: 14 }}>
            Catalogue listing is not live acceptance. Cross-chain minimums,
            network fees and the exact received amount are confirmed per payment
            at quote time, and a payment is only final once the cross-chain order
            settles to USDT-BEP20.
          </p>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Need a coin that is not listed?</h2>
            <p>
              The catalogue is refreshed from our cross-chain asset list.
              If an asset is missing, contact us and we will check whether it can
              be added to the cross-chain route.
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
