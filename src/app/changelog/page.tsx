import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Product changelog",
  description:
    "Notable IgnisPayments releases: settlement and withdrawals, refunds, payment links, tolerance, email verification and the refreshed brand.",
  path: "/changelog",
});

type Release = {
  date: string;
  title: string;
  items: string[];
};

// Entries describe capabilities present in the codebase. Dates are the internal
// milestone dates recorded by the corresponding schema/manual migrations; no
// marketing-only releases are listed.
const RELEASES: Release[] = [
  {
    date: "2026-11-28",
    title: "Brand, theme & discovery refresh",
    items: [
      "New brand badge rolled out as the favicon and app icon, and used everywhere a brand mark appears.",
      "Full light “white + purple” theme across the marketing site, blog, docs, dashboard, admin console and checkout.",
      "Blog article pages use the article's own cover image as the browser-tab icon.",
      "Technical SEO pass: canonical URLs, FAQ structured data, AI-crawler rules in robots.txt and a self-serve sitemap.",
    ],
  },
  {
    date: "2026-11-28",
    title: "Automated payouts",
    items: [
      "Auto-withdraw pays a merchant's available balance to their saved BEP20 address when it clears the minimum.",
      "Operator share is forwarded to the admin payout address from the hot wallet.",
    ],
  },
  {
    date: "2026-11-28",
    title: "Payment tolerance",
    items: [
      "Per-merchant underpayment tolerance in USD: a payment within tolerance counts as paid in full.",
      "Tolerance is snapshotted per invoice so later changes never affect existing payments.",
    ],
  },
  {
    date: "2026-11-28",
    title: "Refunds & payment links",
    items: [
      "USDT-BEP20 refunds with a buyer-supplied refund address and status tracking.",
      "Reusable hosted payment links that create a fresh invoice on each visit.",
    ],
  },
  {
    date: "2026-11-27",
    title: "Email verification",
    items: [
      "New merchants confirm their email before the API accepts requests.",
      "Verification gate stays inert until the mail provider is configured, so nobody is locked out by default.",
    ],
  },
];

export default function ChangelogPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Changelog"
          title="What we have shipped"
          lead="A factual list of notable releases. We list shipped capabilities only — no roadmap promises and no marketing-only entries."
        />

        <section className="section container">
          <h2 className="sr-only">Release history</h2>
          <div className="stack" style={{ gap: 28 }}>
            {RELEASES.map((r) => (
              <div key={r.title + r.date} className="card">
                <div className="between" style={{ alignItems: "baseline" }}>
                  <h3 className="card-title" style={{ margin: 0 }}>
                    {r.title}
                  </h3>
                  <span className="updated">{r.date}</span>
                </div>
                <ul className="prose" style={{ marginTop: 12 }}>
                  {r.items.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Have a suggestion?</h2>
            <p>Tell us what would make IgnisPayments work better for you.</p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/contact">
                Contact us
              </Link>
              <Link className="btn btn-lg" href="/blog">
                Read the blog
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
