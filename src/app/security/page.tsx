import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { COMPANY } from "@/lib/company";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Security & on-chain protection",
  description:
    "How IgnisPayments protects accounts and payments: signed webhooks, hashed API keys, constant-time checks, strict headers, SSRF protection and rate limiting.",
  path: "/security",
});

export default function SecurityPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Security"
          title="Security practices, stated plainly"
          lead="Below is what the platform actually implements — no certifications, uptime percentages or guarantees we cannot evidence. Where a claim would need independent review, it is marked as such."
        />

        <section className="section container">
          <div className="section-head">
            <h2>Account &amp; API protection</h2>
          </div>
          <div className="grid-2">
            <div className="feature">
              <h3>Hashed API keys</h3>
              <p>
                API keys are shown once and never stored in plaintext — only a
                SHA-256 hash and the last four characters are kept. A single
                revocable key exists per account and can be regenerated anytime.
              </p>
            </div>
            <div className="feature">
              <h3>Signed sessions</h3>
              <p>
                Merchant and operator sessions are HTTP-only cookies signed with
                HMAC-SHA256 using a server secret, marked <code>SameSite=Lax</code>{" "}
                and <code>Secure</code> in production, and expire server-side.
              </p>
            </div>
            <div className="feature">
              <h3>Constant-time credential checks</h3>
              <p>
                Password and signature comparisons use constant-time equality so
                responses do not leak information about correct values.
              </p>
            </div>
            <div className="feature">
              <h3>Human verification</h3>
              <p>
                Sign-up, sign-in and the admin console require a self-hosted
                challenge; no third-party CAPTCHA service is involved.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Webhook &amp; network safety</h2>
          </div>
          <div className="grid-2">
            <div className="feature">
              <h3>HMAC-SHA256 webhooks</h3>
              <p>
                Every IPN carries an{" "}
                <code>X-IgnisPayments-Signature: sha256=…</code> header computed
                over the exact request body. Verify it with your merchant secret.
              </p>
            </div>
            <div className="feature">
              <h3>SSRF-guarded callbacks</h3>
              <p>
                Outbound webhook URLs are validated before every attempt and
                restricted to public HTTP(S) endpoints, so a callback cannot be
                pointed at internal services.
              </p>
            </div>
            <div className="feature">
              <h3>Strict security headers</h3>
              <p>
                Production responses set a restrictive Content-Security-Policy,
                HSTS, <code>X-Content-Type-Options</code>, a strict Referrer-Policy,
                and a locked-down Permissions-Policy.
              </p>
            </div>
            <div className="feature">
              <h3>Rate limiting &amp; abuse controls</h3>
              <p>
                Per-account API rate limits (1,200 requests/minute by default),
                per-IP limits on sign-in and sign-up, and a request guard that
                rejects known attack tooling and honeypot paths.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Custody &amp; funds</h2>
          </div>
          <div className="prose">
            <p>
              IgnisPayments is a <b>custodial</b> gateway. Buyer deposits are
              detected on-chain, then converted and settled into a gateway-held
              USDT-BEP20 balance for the merchant. Merchants withdraw to a BEP20
              address they control, on demand or automatically.
            </p>
            <p>
              Because the gateway holds funds, the custody architecture —
              key management, hot/cold wallet policy, signing and reconciliation —
              is documented for independent specialist review. We do not claim to
              have completed that review.
            </p>
            <div className="alert alert-warn">
              Custody, financial-signing and reconciliation changes are blocked
              pending independent review.
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Reporting a vulnerability</h2>
          </div>
          <div className="prose">
            <p>
              If you believe you have found a security issue, please report it
              privately rather than testing against live customer funds or data.
              Include the affected endpoint, a reproduction, and the impact you
              observed.
            </p>
            <p>
              Disclosure contact: <b>{COMPANY.supportEmail}</b>{" "}
              <span className="muted small">
                (pending verification — see below)
              </span>
              .
            </p>
            <div className="review-banner">
              <b>What we will not claim.</b> No platform is &ldquo;unhackable&rdquo;.
              IgnisPayments holds no security certifications and publishes no
              uptime guarantees. Any security assurance beyond the practices above
              requires independent verification.
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Questions about security?</h2>
            <p>Reach out, or read how the API is documented.</p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/contact">
                Contact us
              </Link>
              <Link className="btn btn-lg" href="/docs">
                API reference
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
