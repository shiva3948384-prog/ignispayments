import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { PageHero } from "@/components/content";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "Developer API docs",
  description:
    "Build on IgnisPayments: a REST API, bearer-key authentication, HMAC-SHA256 webhooks, predictable error codes and a hosted checkout.",
  path: "/developers",
});

export default function DevelopersPage() {
  return (
    <>
      <SiteNav />

      <main>
        <PageHero
          eyebrow="Developers"
          title="Everything you need to ship"
          lead="The IgnisPayments API is REST + JSON with a single bearer key, a hosted checkout, and signed webhooks. Authentication, errors and webhook verification are documented end to end."
        >
          <div className="hero-cta">
            <Link className="btn btn-primary" href="/docs">
              API reference
            </Link>
            <Link className="btn" href="/docs#webhooks">
              Webhook guide
            </Link>
          </div>
        </PageHero>

        <section className="section container">
          <div className="section-head">
            <h2>Quick start</h2>
            <p>Three steps from zero to a paid order.</p>
          </div>
          <div className="steps">
            <div className="step">
              <div className="num">1</div>
              <h3>Get a key</h3>
              <p>
                Create an account and confirm your email. Your{" "}
                <code className="mono">igp_live_…</code> key is shown once in the
                dashboard.
              </p>
            </div>
            <div className="step">
              <div className="num">2</div>
              <h3>Create a payment</h3>
              <p>
                POST a USD amount to <code className="mono">/api/v1/payment</code>{" "}
                and send the buyer to <code className="mono">invoice_url</code>.
              </p>
            </div>
            <div className="step">
              <div className="num">3</div>
              <h3>Handle the webhook</h3>
              <p>
                Verify the signature and mark the order paid. Retries are automatic
                and visible in the dashboard.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="grid-2">
            <div className="card">
              <h3 className="card-title">Authentication</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                One bearer key per account. Send it as{" "}
                <code className="mono">Authorization: Bearer igp_live_…</code> or
                an <code className="mono">X-API-Key</code> header. Keys are stored
                hashed and can be regenerated anytime.
              </p>
            </div>
            <div className="card">
              <h3 className="card-title">Rate limits</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Up to <b>1,200 requests/minute</b> per key by default. Over the
                limit returns <code className="mono">429</code> with a{" "}
                <code className="mono">Retry-After</code> hint.
              </p>
            </div>
            <div className="card">
              <h3 className="card-title">Webhooks</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Every status change is POSTed as JSON with an{" "}
                <code className="mono">X-IgnisPayments-Signature</code> header. Up
                to 8 delivery attempts with increasing backoff.
              </p>
            </div>
            <div className="card">
              <h3 className="card-title">Error format</h3>
              <p className="muted" style={{ lineHeight: 1.7 }}>
                Failures return{" "}
                <code className="mono">
                  {`{ "error": { "code", "message" } }`}
                </code>
                , so you can branch on a stable code rather than a message string.
              </p>
            </div>
          </div>
        </section>

        <section className="section container">
          <div className="section-head">
            <h2>Common error codes</h2>
            <p>The full list lives in the API reference.</p>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>HTTP</th>
                  <th>Meaning</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <code className="mono">UNAUTHENTICATED</code>
                  </td>
                  <td>401</td>
                  <td>No API key was sent.</td>
                </tr>
                <tr>
                  <td>
                    <code className="mono">INVALID_KEY</code>
                  </td>
                  <td>401</td>
                  <td>The key is wrong or was revoked.</td>
                </tr>
                <tr>
                  <td>
                    <code className="mono">EMAIL_NOT_VERIFIED</code>
                  </td>
                  <td>403</td>
                  <td>Confirm your merchant email to use the API.</td>
                </tr>
                <tr>
                  <td>
                    <code className="mono">RATE_LIMITED</code>
                  </td>
                  <td>429</td>
                  <td>Too many requests for this key.</td>
                </tr>
                <tr>
                  <td>
                    <code className="mono">OVERLOADED</code>
                  </td>
                  <td>503</td>
                  <td>The server is shedding load — retry shortly.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="section container">
          <div className="prose">
            <h2>Environments</h2>
            <p>
              At present there is a single live environment. Keys are prefixed{" "}
              <code className="mono">igp_live_</code> and move real (test-sized on
              your side) value — there is no separate sandbox key set, and no
              interface in this documentation claims one. Use small amounts when
              validating your integration.
            </p>
          </div>
        </section>

        <section className="section container">
          <div className="cta-band">
            <h2>Read the full reference</h2>
            <p>
              Endpoint-by-endpoint schemas, the payment object, statuses and signing
              examples.
            </p>
            <div className="hero-cta" style={{ marginTop: 0 }}>
              <Link className="btn btn-primary btn-lg" href="/docs">
                Open API docs
              </Link>
              <Link className="btn btn-lg" href="/support">
                Developer support
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
