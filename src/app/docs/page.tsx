import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({
  title: "REST API reference",
  description:
    "IgnisPayments REST API reference: create payments, check status, list currencies and read the minimum amount, with bearer-key auth and signed webhooks.",
  path: "/docs",
});

const BASE = "https://ignispayments.in/api/v1";

function Endpoint({
  method,
  path,
  status = "live",
}: {
  method: "GET" | "POST";
  path: string;
  status?: "live" | "soon";
}) {
  return (
    <div className="endpoint">
      <span className={`method method-${method.toLowerCase()}`}>{method}</span>
      <span className="path">{path}</span>
      {status === "live" ? (
        <span className="badge badge-live" style={{ marginLeft: "auto" }}>
          Live
        </span>
      ) : (
        <span className="badge" style={{ marginLeft: "auto" }}>
          Coming soon
        </span>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="codeblock" style={{ marginTop: 14 }}>
      <div className="codeblock-head">{title}</div>
      <pre>{children}</pre>
    </div>
  );
}

export default function DocsPage() {
  return (
    <>
      <SiteNav />

      <main className="container" style={{ padding: "44px 24px 80px" }}>
        <div className="docs">
          {/* SIDEBAR */}
          <aside className="docs-nav">
            <span className="muted small" style={{ padding: "0 11px 8px" }}>
              ON THIS PAGE
            </span>
            <a href="#overview">Overview</a>
            <a href="#auth">Authentication</a>
            <a href="#currencies">List currencies</a>
            <a href="#create-payment">Create a payment</a>
            <a href="#payment-object">The payment object</a>
            <a href="#statuses">Payment statuses</a>
            <a href="#get-payment">Get a payment</a>
            <a href="#list-payments">List payments</a>
            <a href="#resend-webhook">Resend a webhook</a>
            <a href="#refunds">Refunds</a>
            <a href="#payment-links">Payment links</a>
            <a href="#utilities">Amount utilities</a>
            <a href="#sweeping">Balances &amp; withdrawals</a>
            <a href="#webhooks">Webhooks (IPN)</a>
            <a href="#signature">Verify signatures</a>
            <a href="#errors">Errors</a>
          </aside>

          {/* BODY */}
          <article className="docs-body stack" style={{ gap: 0 }}>
            <section id="overview">
              <span className="eyebrow">API Reference</span>
              <h1 style={{ marginTop: 10 }}>IgnisPayments API reference</h1>
              <p>
                The IgnisPayments API is a simple REST interface. You price a payment in USD, the buyer picks a coin on the returned hosted checkout, and you receive a webhook when it confirms. Every payment is credited to you in USDT. All requests and responses are JSON.
              </p>
              <p>
                <b>Base URL</b>
              </p>
              <div className="code">{BASE}</div>
              <p style={{ marginTop: 16 }}>
                Amounts are strings or numbers. The create call takes the price in <b>USD</b>
                (settled as USDT); the returned <code className="mono">amount</code>{" "}
                is the exact total the buyer must send in their chosen coin,
                including a flat $0.01 gas fee and a 0.5% swap fee. Timestamps are ISO&nbsp;8601 UTC.
              </p>
            </section>

            <section id="auth">
              <h2>Authentication</h2>
              <p>
                Every request is authenticated with the single API key from your
                dashboard (<code className="mono">igp_live_…</code>). Send it as a
                bearer token, or in an <code className="mono">X-API-Key</code>{" "}
                header.
              </p>

              <p>
                Each API key may send up to <b>1,200 requests per minute</b>. Past
                that the API returns <code className="mono">429 RATE_LIMITED</code>{" "}
                with a <code className="mono">Retry-After</code> hint. The limit is
                per account and can be raised with the{" "}
                <code className="mono">API_RATE_LIMIT_PER_MIN</code> deployment
                variable.
              </p>

              <div className="alert alert-warn">
                <b>Confirm your email first.</b> An account must confirm its email
                before the API accepts requests — until then every call returns{" "}
                <code className="mono">403 EMAIL_NOT_VERIFIED</code>. Signing up
                sends a verification link; you can resend it from the dashboard.
              </div>

              <Block title="Bearer token (recommended)">
                <span className="tok-cmd">curl</span> {BASE}/ping \{"\n"}
                {"  "}<span className="tok-flag">-H</span> <span className="tok-str">"Authorization: Bearer igp_live_xxx"</span>
              </Block>

              <Block title="X-API-Key header">
                <span className="tok-cmd">curl</span> {BASE}/ping \{"\n"}
                {"  "}<span className="tok-flag">-H</span> <span className="tok-str">"X-API-Key: igp_live_xxx"</span>
              </Block>

              <Block title="Check that your key works — 200 OK">
                {"{"}
                {"\n  "}<span className="tok-key">"ok"</span>: <span className="tok-num">true</span>,
                {"\n  "}<span className="tok-key">"merchant_id"</span>: <span className="tok-str">"cm4x…"</span>,
                {"\n  "}<span className="tok-key">"api_key"</span>: <span className="tok-str">"igp_live_••••9c2c"</span>,
                {"\n  "}<span className="tok-key">"currencies"</span>: <span className="tok-num">18</span>,
                {"\n  "}<span className="tok-key">"time"</span>: <span className="tok-str">"2026-11-22T12:00:00.000Z"</span>
                {"\n}"}
              </Block>

              <div className="alert alert-warn" style={{ marginTop: 16 }}>
                Keep your API key on your server only. Never ship it to a
                browser or mobile app — use the hosted checkout URL for those.
              </div>
            </section>

            <section id="currencies">
              <h2>List currencies</h2>
              <p>
                Returns every coin and network you can accept (18 by default).
                Pass any returned <code className="mono">id</code> as{" "}
                <code className="mono">currency</code> when creating a payment, or
                omit it and let the buyer choose on the checkout.
              </p>
              <Endpoint method="GET" path="/currencies" />
              <Block title="200 OK">
                {"{"}
                {"\n  "}<span className="tok-key">"currencies"</span>: [{"\n"}
                {"    "}
                {"{"}
                <span className="tok-key">"id"</span>: <span className="tok-str">"USDT.BEP20"</span>,{" "}
                <span className="tok-key">"symbol"</span>: <span className="tok-str">"USDT"</span>,{" "}
                <span className="tok-key">"network"</span>: <span className="tok-str">"BNB Smart Chain"</span>,{"\n"}
                {"      "}
                <span className="tok-key">"network_code"</span>: <span className="tok-str">"BEP20"</span>,{" "}
                <span className="tok-key">"decimals"</span>: <span className="tok-num">18</span>,{" "}
                <span className="tok-key">"min_confirmations"</span>: <span className="tok-num">15</span>
                {"}"}
                {"\n  "}]
                {"\n  "}]
                {"\n}"}
              </Block>
            </section>

            <section id="create-payment">
              <h2>Create a payment</h2>
              <p>
                Creates a new payment and reserves a fresh deposit address. Use{" "}
                <code className="mono">order_id</code> to attach your own order
                reference — it is echoed back in the payment and every webhook.
              </p>
              <Endpoint method="POST" path="/payment" />

              <h3>Request body</h3>
              <table className="params">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Type</th>
                    <th>Description</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><code>amount</code> <span className="required">required</span></td>
                    <td>number</td>
                    <td>Price in USD (USDT), e.g. <code>49.99</code>. The buyer&apos;s coin amount plus a flat $0.01 gas fee and a 0.5% swap fee are added on top.</td>
                  </tr>
                  <tr>
                    <td><code>currency</code></td>
                    <td>string</td>
                    <td>Coin the buyer pays with (any <code>/currencies</code> id). Optional — if omitted it defaults to <code>USDT.BEP20</code> and the buyer can switch on the checkout.</td>
                  </tr>
                  <tr>
                    <td><code>network</code></td>
                    <td>string</td>
                    <td>Optional network for the currency. Omit to use the coin&apos;s default network.</td>
                  </tr>
                  <tr>
                    <td><code>order_id</code></td>
                    <td>string</td>
                    <td>Your internal order reference. Repeated calls with the same <code>order_id</code> are <b>idempotent</b> — you get the existing payment back instead of a duplicate (so retries and coin-switch retries are safe).</td>
                  </tr>
                  <tr>
                    <td><code>order_description</code></td>
                    <td>string</td>
                    <td>Free-text note shown to the buyer on the checkout. <code>description</code> is accepted as an alias.</td>
                  </tr>
                  <tr>
                    <td><code>callback_url</code></td>
                    <td>string</td>
                    <td>Public HTTP(S) URL (private/internal hosts are rejected) we POST the IPN to when the status changes.</td>
                  </tr>
                  <tr>
                    <td><code>success_url</code></td>
                    <td>string</td>
                    <td>Where to send the buyer after a successful payment. <code>return_url</code> is accepted as an alias.</td>
                  </tr>
                  <tr>
                    <td><code>cancel_url</code></td>
                    <td>string</td>
                    <td>Where to send the buyer if they cancel an unpaid invoice (or press “Return to merchant”).</td>
                  </tr>
                  <tr>
                    <td><code>partially_paid_url</code></td>
                    <td>string</td>
                    <td>Where a buyer who has underpaid can go while the invoice is still open.</td>
                  </tr>
                  <tr>
                    <td><code>refund_address</code></td>
                    <td>string</td>
                    <td>Optional USDT-BEP20 address to send refunds to. Validated as <code>0x</code> + 40 hex. A buyer can also add one on the hosted checkout.</td>
                  </tr>
                  <tr>
                    <td><code>expires_in</code></td>
                    <td>integer</td>
                    <td>Seconds until the payment expires. Default 1800 (30 minutes), capped at 86400. The checkout shows the same countdown.</td>
                  </tr>
                </tbody>
              </table>

              <Block title="200 OK · payment created">
                {"{"}
                {"\n  "}<span className="tok-key">"payment_id"</span>: <span className="tok-str">"pay_9f3k2m1q"</span>,
                {"\n  "}<span className="tok-key">"status"</span>: <span className="tok-str">"waiting"</span>,
                {"\n  "}<span className="tok-key">"address"</span>: <span className="tok-str">"0xD7A4...100D1b"</span>,
                {"\n  "}<span className="tok-key">"amount"</span>: <span className="tok-str">"50.190000000000000000"</span>,
                {"\n  "}<span className="tok-key">"currency"</span>: <span className="tok-str">"USDT"</span>,
                {"\n  "}<span className="tok-key">"network"</span>: <span className="tok-str">"BEP20"</span>,
                {"\n  "}<span className="tok-key">"amount_received"</span>: <span className="tok-str">"0"</span>,
                {"\n  "}<span className="tok-key">"confirmations"</span>: <span className="tok-num">0</span>,
                {"\n  "}<span className="tok-key">"order_id"</span>: <span className="tok-str">"ORD-1042"</span>,
                {"\n  "}<span className="tok-key">"checkout_url"</span>: <span className="tok-str">"https://ignispayments.in/pay/pay_9f3k2m1q"</span>,
                {"\n  "}<span className="tok-key">"success_url"</span>: <span className="tok-num">null</span>,
                {"\n  "}<span className="tok-key">"cancel_url"</span>: <span className="tok-str">"https://shop.example.com/cart"</span>,
                {"\n  "}<span className="tok-key">"partially_paid_url"</span>: <span className="tok-num">null</span>,
                {"\n  "}<span className="tok-key">"description"</span>: <span className="tok-str">"Pro plan — November"</span>,
                {"\n  "}<span className="tok-key">"refunded_amount"</span>: <span className="tok-str">"0"</span>,
                {"\n  "}<span className="tok-key">"expires_at"</span>: <span className="tok-str">"2026-11-22T13:00:00.000Z"</span>,
                {"\n  "}<span className="tok-key">"created_at"</span>: <span className="tok-str">"2026-11-22T12:00:00.000Z"</span>
                {"\n}"}
              </Block>
            </section>

            <section id="cancel">
              <h2>Cancel a payment</h2>
              <p>
                On the hosted checkout the buyer can cancel an invoice while
                nothing has been paid. That fires a{" "}
                <code className="mono">payment.cancelled</code> webhook and sends
                the buyer to your <code className="mono">cancel_url</code>. A
                payment with any funds received cannot be cancelled this way — it
                settles as partially_paid/underpaid instead.
              </p>
              <Endpoint method="POST" path="/payment/{payment_id}/cancel" />
              <Block title="200 OK">
                {"{"}
                {"\n  "}<span className="tok-key">"ok"</span>: <span className="tok-num">true</span>,
                {"\n  "}<span className="tok-key">"status"</span>: <span className="tok-str">"cancelled"</span>,
                {"\n  "}<span className="tok-key">"cancel_url"</span>: <span className="tok-str">"https://shop.example.com/cart"</span>
                {"\n}"}
              </Block>
            </section>

            <section id="payment-object">
              <h2>The payment object</h2>
              <p>
                Every payment is returned as a JSON object with the same shape, so
                you can use the same parser for the create response, the status
                endpoint and webhook bodies.
              </p>
              <table className="params">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Description</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td><code>payment_id</code></td><td>Unique id, prefixed <code>pay_</code>.</td></tr>
                  <tr><td><code>status</code></td><td>Current status (see below).</td></tr>
                  <tr><td><code>address</code></td><td>Deposit address the customer pays to.</td></tr>
                  <tr><td><code>amount</code></td><td>Exact total the buyer must send in their coin (price + flat $0.01 gas + 0.5% swap fee).</td></tr>
                  <tr><td><code>amount_received</code></td><td>Total confirmed so far.</td></tr>
                  <tr><td><code>currency</code></td><td>Symbol of the coin the buyer is paying with.</td></tr>
                  <tr><td><code>currency_id</code></td><td>Full id including the network, e.g. <code>USDT.BEP20</code> or <code>BTC</code>.</td></tr>
                  <tr><td><code>network</code></td><td>Network of the coin the buyer is paying with.</td></tr>
                  <tr><td><code>confirmations</code></td><td>On-chain confirmations seen.</td></tr>
                  <tr><td><code>txid</code></td><td>Transaction hash once detected.</td></tr>
                  <tr><td><code>checkout_url</code></td><td>Hosted payment page for the buyer.</td></tr>
                  <tr><td><code>order_id</code></td><td>Your reference, unchanged.</td></tr>
                  <tr><td><code>description</code></td><td>Free-text note shown on the checkout, or <code>null</code>.</td></tr>
                  <tr><td><code>success_url</code></td><td>Buyer redirect target you supplied, or <code>null</code>.</td></tr>
                  <tr><td><code>cancel_url</code></td><td>Where a cancelling buyer is sent, or <code>null</code>.</td></tr>
                  <tr><td><code>partially_paid_url</code></td><td>Where a buyer who has underpaid can continue, or <code>null</code>.</td></tr>
                  <tr><td><code>refunded_amount</code></td><td>USDT already refunded on this payment.</td></tr>
                  <tr><td><code>refund_address</code></td><td>The buyer&apos;s USDT-BEP20 refund address, if one was supplied, or <code>null</code>.</td></tr>
                  <tr><td><code>created_at</code></td><td>ISO-8601 creation timestamp.</td></tr>
                  <tr><td><code>expires_at</code></td><td>When the address stops being valid.</td></tr>
                </tbody>
              </table>
            </section>

            <section id="statuses">
              <h2>Payment statuses</h2>
              <p>
                A payment is re-read on-chain while it matters: the hosted
                checkout refreshes the deposit address every few seconds while
                the buyer has it open, and the buyer can press “check now” for an
                instant update. Opening your dashboard&apos;s Payments page also
                refreshes the newest open payments on-chain. The merchant API
                reports the latest status we have stored.
              </p>
              <ul>
                <li><b>waiting</b> - address issued, no transaction seen yet.</li>
                <li><b>confirming</b> - the exact amount arrived, collecting confirmations (the buyer sees “Processing your transaction”).</li>
                <li><b>finished</b> - exact amount received and enough confirmations reached; safe to fulfil the order.</li>
                <li><b>partially_paid</b> - less than the exact amount arrived, invoice still open (the buyer can send the rest).</li>
                <li><b>overpaid</b> - more than the exact amount arrived; the merchant settles the difference with the buyer.</li>
                <li><b>underpaid</b> - less than the exact amount arrived and the payment window has closed; the merchant returns the funds.</li>
                <li><b>expired</b> - nothing arrived within the payment window.</li>
                <li><b>cancelled</b> - the buyer cancelled an unpaid invoice.</li>
                <li><b>refunded</b> - a refund was paid back to the buyer.</li>
              </ul>
              <p className="muted small">
                Live on-chain detection covers every supported coin and network.
                The merchant is always credited in USDT.
              </p>
            </section>

            <section id="get-payment">
              <h2>Get a payment</h2>
              <p>Fetch the current state of a payment by id.</p>
              <Endpoint method="GET" path="/payment/{payment_id}" />
              <Block title="200 OK">
                <span className="tok-cmd">curl</span> {BASE}/payment/pay_9f3k2m1q \{"\n"}
                {"  "}<span className="tok-flag">-H</span> <span className="tok-str">"Authorization: Bearer igp_live_xxx"</span>
              </Block>
            </section>

            <section id="list-payments">
              <h2>List payments</h2>
              <p>
                Returns your payments, newest first. Filter with{" "}
                <code className="mono">status</code>, <code className="mono">order_id</code>,{" "}
                <code className="mono">limit</code> and <code className="mono">offset</code>.
              </p>
              <Endpoint method="GET" path="/payments" />
            </section>

            <section id="resend-webhook">
              <h2>Resend a webhook</h2>
              <p>
                If your IPN endpoint was down and exhausted its retries, ask us to
                queue a fresh delivery for the payment&apos;s current status.
              </p>
              <Endpoint method="POST" path="/payment/{payment_id}/resend-webhook" />
              <Block title="200 OK">
                {"{"}
                {"\n  "}<span className="tok-key">"ok"</span>: <span className="tok-num">true</span>,
                {"\n  "}<span className="tok-key">"event"</span>: <span className="tok-str">"payment.finished"</span>,
                {"\n  "}<span className="tok-key">"delivery_id"</span>: <span className="tok-str">"whd_..."</span>,
                {"\n  "}<span className="tok-key">"callback_url"</span>: <span className="tok-str">"https://shop.example.com/ipn"</span>
                {"\n}"}
              </Block>
            </section>

            <section id="refunds">
              <h2>Refunds</h2>
              <p>
                Send money back to a buyer on a paid invoice. Refunds are always
                paid in <b>USDT on BEP20</b>. Create one from the API or from{" "}
                <b>Dashboard → Refunds</b>; the amount is reserved from your
                available balance immediately and released if the request is
                rejected.
              </p>
              <Endpoint method="POST" path="/refund" />
              <table className="params">
                <thead>
                  <tr><th>Field</th><th>Description</th></tr>
                </thead>
                <tbody>
                  <tr><td><code>payment_id</code> <span className="required">required</span></td><td>The payment to refund.</td></tr>
                  <tr><td><code>address</code> <span className="required">required</span></td><td>Buyer&apos;s USDT-BEP20 address that receives the refund.</td></tr>
                  <tr><td><code>amount</code></td><td>USDT to refund. Omit for the full remaining amount.</td></tr>
                  <tr><td><code>reason</code></td><td>Optional note for your records.</td></tr>
                </tbody>
              </table>
              <Endpoint method="GET" path="/refund/{refund_id}" />
              <Endpoint method="GET" path="/refunds" />
              <p>
                A refund moves through <code className="mono">pending</code> →{" "}
                <code className="mono">processing</code> →{" "}
                <code className="mono">paid</code> (or{" "}
                <code className="mono">rejected</code>/<code className="mono">failed</code>).
                When the operator broadcasts the transfer the payment&apos;s{" "}
                <code className="mono">refunded_amount</code> is updated and a{" "}
                <code className="mono">payment.refunded</code> webhook fires with the
                refund details.
              </p>
            </section>

            <section id="payment-links">
              <h2>Payment links</h2>
              <p>
                Create a reusable hosted link for a fixed price — handy for
                invoices, donations or chat. Visiting the returned{" "}
                <code className="mono">url</code> shows the amount and mints a
                fresh payment when the buyer continues.
              </p>
              <Endpoint method="POST" path="/payment-link" />
              <table className="params">
                <thead>
                  <tr><th>Field</th><th>Description</th></tr>
                </thead>
                <tbody>
                  <tr><td><code>amount</code> <span className="required">required</span></td><td>Price in USD to charge each time.</td></tr>
                  <tr><td><code>title</code></td><td>Short label shown to the buyer.</td></tr>
                  <tr><td><code>description</code></td><td>Longer note shown to the buyer.</td></tr>
                  <tr><td><code>currency</code></td><td>Optional fixed pay coin; otherwise the buyer chooses.</td></tr>
                  <tr><td><code>success_url</code>, <code>cancel_url</code>, <code>callback_url</code></td><td>Applied to every payment the link creates.</td></tr>
                </tbody>
              </table>
              <Endpoint method="GET" path="/payment-link/{link_id}" />
              <Endpoint method="GET" path="/payment-links" />
            </section>

            <section id="utilities">
              <h2>Amount utilities</h2>
              <p>
                Price an invoice before creating it, list live rates, and check the
                smallest accepted amount.
              </p>
              <Endpoint method="GET" path="/estimate?amount=10&amp;currency_to=USDT.BEP20" />
              <p className="muted small">
                Returns the coin amount, the flat $0.01 gas fee, the 0.5% swap fee and the exact total
                the buyer would send, without creating a payment.
              </p>
              <Endpoint method="GET" path="/exchange-rates" />
              <p className="muted small">
                Live USD price of every supported asset (<code className="mono">base: "USD"</code>).
              </p>
              <Endpoint method="GET" path="/min-amount?currency_to=BTC" />
              <p className="muted small">
                The smallest invoice the gateway accepts, in USD (<b>$0.10</b>),
                plus the number of supported coins. Pass{" "}
                <code className="mono">currency_to</code> (and optionally{" "}
                <code className="mono">network</code>) to get the exact minimum a
                buyer must send in that coin — price + $0.01 gas + 0.5% swap — instead of
                pricing it yourself with <code className="mono">/estimate</code>.
                This is the <b>invoice</b> minimum only; withdrawals have a separate{" "}
                <b>$1</b> minimum.
              </p>
              <Endpoint method="GET" path="/status" />
              <p className="muted small">
                Public liveness probe — no API key required.
              </p>
            </section>

            <section id="sweeping">
              <h2>Balances &amp; withdrawals</h2>
              <p>
                Every payment is credited to your balance in <b>USDT</b> at the
                price you listed. The buyer pays a flat $0.01 network gas fee and a 0.5%
                swap fee on top, in the coin they chose — those stay with the
                operator and are never deducted from your balance.
              </p>
              <p>
                Withdraw instantly any time from{" "}
                <b>Dashboard → Instant Withdrawals</b>. Payouts are sent in{" "}
                <b>USDT on BEP20</b> and the on-chain <b>transaction id</b> appears
                in your history (and on screen) the moment the transfer is
                broadcast. Withdrawals start at a <b>$1 minimum</b> (distinct from
                the <b>$0.10</b> minimum invoice), and auto-withdraw pays out once
                your balance clears it.
              </p>
              <p>
                The gateway keeps a <b>5% commission on each withdrawal</b>. The
                requested amount is the gross; 95% is sent to your address and the
                5% is the fee. This is the only gateway commission — nothing is
                taken from your payments as they come in.
              </p>
              <div className="alert alert-warn">
                USDT-BEP20 payouts only. Double-check the payout address — on-chain
                transfers cannot be reversed.
              </div>
            </section>

            <section id="webhooks">
              <h2>Webhooks (IPN)</h2>
              <p>
                Pass a <code className="mono">callback_url</code> when creating a
                payment and we POST a JSON body every time the status changes.
                Respond with any HTTP <b>2xx</b> within 10 seconds; otherwise we
                retry with backoff (1m, 5m, 15m, 1h, 3h, 6h, 12h, 24h) up to 8
                attempts, at-least-once.
              </p>
              <Block title="POST · your callback_url">
                {"{"}
                {"\n  "}<span className="tok-key">"event"</span>: <span className="tok-str">"payment.finished"</span>,
                {"\n  "}<span className="tok-key">"payment_id"</span>: <span className="tok-str">"pay_9f3k2m1q"</span>,
                {"\n  "}<span className="tok-key">"order_id"</span>: <span className="tok-str">"ORD-1042"</span>,
                {"\n  "}<span className="tok-key">"status"</span>: <span className="tok-str">"finished"</span>,
                {"\n  "}<span className="tok-key">"amount"</span>: <span className="tok-str">"49.990000"</span>,
                {"\n  "}<span className="tok-key">"amount_received"</span>: <span className="tok-str">"49.990000"</span>,
                {"\n  "}<span className="tok-key">"currency"</span>: <span className="tok-str">"USDT"</span>,
                {"\n  "}<span className="tok-key">"network"</span>: <span className="tok-str">"BEP20"</span>,
                {"\n  "}<span className="tok-key">"txid"</span>: <span className="tok-str">"0xabc…"</span>,
                {"\n  "}<span className="tok-key">"confirmations"</span>: <span className="tok-num">15</span>
                {"\n}"}
              </Block>
              <p style={{ marginTop: 14 }}>
                The <code className="mono">event</code> is{" "}
                <code className="mono">payment.&lt;status&gt;</code>, so you will
                receive <code className="mono">payment.confirming</code>,{" "}
                <code className="mono">payment.partially_paid</code>,{" "}
                <code className="mono">payment.overpaid</code>,{" "}
                <code className="mono">payment.underpaid</code>,{" "}
                <code className="mono">payment.finished</code>,{" "}
                <code className="mono">payment.cancelled</code>,{" "}
                <code className="mono">payment.refunded</code> and{" "}
                <code className="mono">payment.expired</code>. Each request also
                carries <code className="mono">X-IgnisPayments-Event</code> and{" "}
                <code className="mono">X-IgnisPayments-Delivery</code> (a unique id for
                de-duplication) headers.
              </p>
            </section>

            <section id="signature">
              <h2>Verify signatures</h2>
              <p>
                Every webhook carries a signature header so you can be sure it came
                from us:
              </p>
              <div className="code">X-IgnisPayments-Signature: sha256=&lt;hmac&gt;</div>
              <p style={{ marginTop: 14 }}>
                Compute <code className="mono">HMAC-SHA256</code> over the <b>raw</b>
                request body using your <b>webhook signing secret</b> (dashboard →
                Webhooks) and compare it in constant time.
              </p>
              <Block title="Node.js">
                <span className="tok-key">import</span> crypto <span className="tok-key">from</span> <span className="tok-str">"node:crypto"</span>;{"\n\n"}
                <span className="tok-key">const</span> sig = crypto{"\n"}
                {"  "}.createHmac(<span className="tok-str">"sha256"</span>, process.env.IGNISPAYMENTS_WEBHOOK_SECRET){"\n"}
                {"  "}.update(rawBody){"\n"}
                {"  "}.digest(<span className="tok-str">"hex"</span>);{"\n\n"}
                <span className="tok-key">if</span> (<span className="tok-str">`sha256=${"{sig}"}`</span> !== header) <span className="tok-key">throw</span> <span className="tok-key">new</span> Error(<span className="tok-str">"bad signature"</span>);
              </Block>
            </section>

            <section id="errors">
              <h2>Errors</h2>
              <p>
                Failures use standard HTTP status codes and a consistent body:
              </p>
              <Block title="4xx / 5xx">
                {"{"}
                {"\n  "}<span className="tok-key">"error"</span>: {"{"}
                {"\n    "}<span className="tok-key">"code"</span>: <span className="tok-str">"INVALID_KEY"</span>,
                {"\n    "}<span className="tok-key">"message"</span>: <span className="tok-str">"Invalid API secret."</span>
                {"\n  }"}
                {"\n}"}
              </Block>
              <table className="params">
                <thead>
                  <tr><th>Status</th><th>Meaning</th></tr>
                </thead>
                <tbody>
                  <tr><td><code>400</code></td><td>Validation failed — check the field.</td></tr>
                  <tr><td><code>401</code></td><td>Missing or invalid API key.</td></tr>
                  <tr><td><code>403</code></td><td>Email not verified — confirm your merchant email first.</td></tr>
                  <tr><td><code>404</code></td><td>Payment not found.</td></tr>
                  <tr><td><code>409</code></td><td>Conflict — e.g. refund exceeds your balance, a refund is already closed, or funds were already received. A repeated <code>order_id</code> is <b>not</b> a 409: it is idempotent and returns the existing payment.</td></tr>
                  <tr><td><code>429</code></td><td>Rate limit exceeded.</td></tr>
                  <tr><td><code>500</code></td><td>Something broke on our side.</td></tr>
                </tbody>
              </table>
            </section>

            <div className="card" style={{ marginTop: 46, textAlign: "center" }}>
              <h3 style={{ marginTop: 0 }}>Ready to build?</h3>
              <p className="muted" style={{ marginTop: 0 }}>
                Grab your key and try the live <code className="mono">/ping</code> endpoint.
              </p>
              <Link className="btn btn-primary" href="/signup">
                Create merchant account
              </Link>
            </div>
          </article>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}
