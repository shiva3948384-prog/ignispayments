import Link from "next/link";
import { BrandMark } from "./icons";

// Site-wide footer. Groups the marketing, developer, support and legal pages so
// every public surface is reachable from any page. Kept as a static server
// component (no request-time APIs) so pages stay prerenderable.
export function SiteFooter() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <Link className="brand" href="/">
              <BrandMark size={80} />
              IgnisPayments
            </Link>
            <p className="muted small" style={{ marginTop: 14, lineHeight: 1.7, maxWidth: 280 }}>
              One REST API to accept payments in Bitcoin, Ethereum, USDT and every
              major coin. Settle in USDT-BEP20.
            </p>
          </div>

          <div>
            <h2>Product</h2>
            <ul>
              <li><Link href="/pricing">Pricing</Link></li>
              <li><Link href="/currencies">Supported coins</Link></li>
              <li><Link href="/integrations">Integrations</Link></li>
              <li><Link href="/developers">Developers</Link></li>
              <li><Link href="/security">Security</Link></li>
              <li><Link href="/status">Status</Link></li>
              <li><Link href="/changelog">Changelog</Link></li>
            </ul>
          </div>

          <div>
            <h2>Resources</h2>
            <ul>
              <li><Link href="/docs">API reference</Link></li>
              <li><Link href="/docs#webhooks">Webhooks</Link></li>
              <li><Link href="/blog">Blog</Link></li>
              <li><Link href="/support">Help center</Link></li>
              <li><Link href="/about">About</Link></li>
              <li><Link href="/contact">Contact</Link></li>
            </ul>
          </div>

          <div>
            <h2>Legal</h2>
            <ul>
              <li><Link href="/privacy-policy">Privacy Policy</Link></li>
              <li><Link href="/terms-of-service">Terms of Service</Link></li>
              <li><Link href="/refund-policy">Refund Policy</Link></li>
              <li><Link href="/aml-policy">AML / KYC Policy</Link></li>
              <li><Link href="/acceptable-use-policy">Acceptable Use</Link></li>
              <li><Link href="/cookie-policy">Cookie Policy</Link></li>
              <li><Link href="/merchant-agreement">Merchant Agreement</Link></li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} IgnisPayments. All rights reserved.</span>
          <span className="muted small">Powered &amp; secured by IgnisPayments</span>
          <span className="mono">api base: /api/v1</span>
        </div>
      </div>
    </footer>
  );
}
