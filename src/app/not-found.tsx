import Link from "next/link";
import type { Metadata } from "next";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: false },
};

// Branded 404. Rendered inside the root layout (background + structured data),
// with the standard nav and footer so visitors can navigate onward instead of
// hitting a dead end.
export default function NotFound() {
  return (
    <>
      <SiteNav />
      <main className="container" style={{ padding: "80px 24px 96px", textAlign: "center" }}>
        <span className="eyebrow">Error 404</span>
        <h1 style={{ fontSize: "clamp(32px, 6vw, 56px)", letterSpacing: "-0.04em", margin: "14px 0 0" }}>
          This page could not be found
        </h1>
        <p className="muted" style={{ maxWidth: 520, margin: "16px auto 0", lineHeight: 1.7 }}>
          The link may be broken, or the page may have moved. Check the URL, or use
          one of the shortcuts below.
        </p>

        <div className="hero-cta" style={{ justifyContent: "center" }}>
          <Link className="btn btn-primary btn-lg" href="/">
            Back home
          </Link>
          <Link className="btn btn-lg" href="/docs">
            API docs
          </Link>
        </div>

        <div className="chip-row" style={{ justifyContent: "center", marginTop: 26 }}>
          <Link className="chip" href="/pricing">
            Pricing
          </Link>
          <Link className="chip" href="/currencies">
            Currencies
          </Link>
          <Link className="chip" href="/developers">
            Developers
          </Link>
          <Link className="chip" href="/support">
            Support
          </Link>
          <Link className="chip" href="/status">
            Status
          </Link>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
