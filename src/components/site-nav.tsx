import Link from "next/link";
import { NavAuth } from "./nav-auth";
import { BrandMark, Icon } from "./icons";

// Pure, static markup: no cookies, no database. Keeping this component free of
// request-time APIs lets Next prerender the landing and docs pages, which the
// CDN can then serve to huge anonymous audiences without touching the origin.
export function SiteNav() {
  return (
    <nav className="nav">
      <div className="container nav-inner">
        <Link className="brand" href="/">
          <BrandMark size={42} />
          IgnisPayments
        </Link>

        <div className="row">
          <div className="nav-links">
            <Link className="nav-link" href="/#features">
              Features
            </Link>
            <Link className="nav-link" href="/#coins">
              Coins
            </Link>
            <Link className="nav-link" href="/#how">
              How it works
            </Link>
            <Link className="nav-link" href="/pricing">
              Pricing
            </Link>
            <Link className="nav-link" href="/developers">
              Developers
            </Link>
            <Link className="nav-link" href="/blog">
              Blog
            </Link>
            <Link className="nav-link" href="/docs">
              API Docs
            </Link>
          </div>

          {/* Desktop-only auth buttons. On phones these move inside the menu
              below, so the top bar stays a single clean row (brand + menu). */}
          <span className="nav-cta">
            <NavAuth />
          </span>

          {/* Mobile-only menu. A plain <details> keeps this a zero-JS server
              component, so the landing page stays statically cached. */}
          <details className="nav-mobile">
            <summary aria-label="Open menu">
              <Icon name="menu" size={20} />
            </summary>
            <div className="nav-mobile-panel">
              <Link className="nav-link" href="/#features">
                Features
              </Link>
              <Link className="nav-link" href="/#coins">
                Coins
              </Link>
              <Link className="nav-link" href="/#how">
                How it works
              </Link>
              <Link className="nav-link" href="/pricing">
                Pricing
              </Link>
              <Link className="nav-link" href="/developers">
                Developers
              </Link>
              <Link className="nav-link" href="/blog">
                Blog
              </Link>
              <Link className="nav-link" href="/docs">
                API Docs
              </Link>
              <div className="nav-mobile-cta">
                <NavAuth />
              </div>
            </div>
          </details>
        </div>
      </div>
    </nav>
  );
}