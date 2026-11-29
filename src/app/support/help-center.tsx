"use client";

import { useMemo, useState } from "react";

type Article = {
  category: string;
  title: string;
  body: string;
};

const ARTICLES: Article[] = [
  {
    category: "Getting started",
    title: "Create your first payment",
    body: "Create an account, confirm your email, then POST a USD amount to /api/v1/payment with your API key. The response contains an invoice_url to send the buyer to and an address with a QR code.",
  },
  {
    category: "Getting started",
    title: "Where is my API key?",
    body: "Your igp_live_ key is shown once on the dashboard when created. If you lose it, regenerate it — the old key stops working immediately.",
  },
  {
    category: "Payments",
    title: "Why is a payment still pending?",
    body: "A payment is pending while it waits for the minimum confirmations for its network. The hosted checkout shows live status as confirmations accumulate; the webhook fires when it becomes final.",
  },
  {
    category: "Payments",
    title: "What does underpaid or overpaid mean?",
    body: "Each invoice has a tolerance set per merchant. A payment within tolerance is treated as paid in full; below it, the invoice becomes partially paid; above it, overpaid. Overpaid and within-tolerance payments still complete.",
  },
  {
    category: "Payments",
    title: "Which coin should a customer pay with?",
    body: "Any of the 18 supported assets. Paying in USDT-BEP20 carries no swap fee because it is already the settlement coin; other coins add a 0.5% swap fee to the buyer's amount.",
  },
  {
    category: "Settlement",
    title: "How do withdrawals work?",
    body: "Your balance is settled in USDT-BEP20. Withdraw on demand from the dashboard or enable auto-withdraw. A 5% commission applies at withdrawal (0% for approved accounts), with a $1 minimum, and every payout returns an on-chain txid.",
  },
  {
    category: "Settlement",
    title: "What is the minimum withdrawal?",
    body: "Withdrawals start at $1 and sweeps at $1. The operator console can force a smaller withdrawal when a balance would otherwise be stranded.",
  },
  {
    category: "Webhooks",
    title: "How do I verify a webhook signature?",
    body: "Compute HMAC-SHA256 of the exact raw request body using your merchant webhook secret and compare it to the X-IgnisPayments-Signature header (after the sha256= prefix). The docs include a verification example.",
  },
  {
    category: "Webhooks",
    title: "Will I receive duplicate webhooks?",
    body: "Delivery is at-least-once. Your handler should be idempotent — key on the delivery id or payment id and ignore a repeat of an event you have already processed.",
  },
  {
    category: "Account",
    title: "I did not get the verification email",
    body: "Email verification activates when the mail provider is configured. Until then the gate is inert. When it is active you can resend the link from the dashboard.",
  },
  {
    category: "Account",
    title: "How do I change my payout address?",
    body: "Open the dashboard wallets section and save a BEP20 address. Auto-withdraw stays off until an address is set, so nothing is paid out to an unknown wallet.",
  },
  {
    category: "Security",
    title: "How do I report a vulnerability?",
    body: "Report privately with a reproduction and impact — do not test against live customer funds or data. See the security page for the disclosure channel.",
  },
];

const CATEGORIES = ["All", ...Array.from(new Set(ARTICLES.map((a) => a.category)))];

export function HelpCenter() {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return ARTICLES.filter((a) => {
      if (cat !== "All" && a.category !== cat) return false;
      if (!needle) return true;
      return (
        a.title.toLowerCase().includes(needle) ||
        a.body.toLowerCase().includes(needle) ||
        a.category.toLowerCase().includes(needle)
      );
    });
  }, [q, cat]);

  return (
    <div className="stack">
      <div className="row wrap" style={{ gap: 12 }}>
        <input
          className="input"
          style={{ flex: "1 1 260px" }}
          type="search"
          placeholder="Search help articles…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search help articles"
        />
        <select
          className="input"
          style={{ flex: "0 0 190px" }}
          value={cat}
          onChange={(e) => setCat(e.target.value)}
          aria-label="Filter by category"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <p className="muted small">
        {results.length} article{results.length === 1 ? "" : "s"}
        {cat !== "All" ? ` in ${cat}` : ""}
        {q.trim() ? ` matching “${q.trim()}”` : ""}.
      </p>

      {results.length === 0 ? (
        <div className="card" style={{ textAlign: "center", padding: 32 }}>
          <p className="muted" style={{ margin: 0 }}>
            No articles match your search. Try a different word, or use the contact
            page.
          </p>
        </div>
      ) : (
        <div className="stack">
          {results.map((a) => (
            <details className="faq-item" key={a.title}>
              <summary>
                <span className="chip" style={{ marginRight: 10 }}>
                  {a.category}
                </span>
                {a.title}
              </summary>
              <p>{a.body}</p>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
