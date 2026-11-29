"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader } from "@/components/loader";

type DeliveryRow = {
  id: string;
  paymentId: string | null;
  event: string;
  url: string;
  status: "pending" | "success" | "failed" | string;
  attempts: number;
  maxAttempts: number;
  responseStatus: number | null;
  error: string | null;
  nextAttemptAt: string;
  deliveredAt: string | null;
  createdAt: string;
};

function statusBadge(status: string) {
  if (status === "success") return <span className="badge badge-live">Delivered</span>;
  if (status === "failed") return <span className="badge badge-dead">Failed</span>;
  return <span className="badge">Retrying</span>;
}

export default function WebhooksPage() {
  const [secret, setSecret] = useState("");
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [url, setUrl] = useState("");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/webhooks");
      const data = await res.json();
      if (res.ok) {
        setSecret(data.secret);
        setDeliveries(data.deliveries);
      }
    } catch {
      /* network error — keep the spinner from hanging forever */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sendTest() {
    setTesting(true);
    setResult(null);
    try {
      const res = await fetch("/api/webhooks/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResult({ ok: false, text: data.error ?? "Could not send test" });
        return;
      }
      const d = data.delivery;
      setResult({
        ok: data.ok,
        text: data.ok
          ? `Delivered (HTTP ${d.responseStatus}) on attempt ${d.attempts}.`
          : `Attempt ${d.attempts} failed: ${d.error ?? "no response"}. We will keep retrying.`,
      });
      await load();
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div>
        <h1 className="page-title">Webhooks</h1>
        <p className="muted small" style={{ margin: "6px 0 0" }}>
          We POST a signed JSON body to your callback URL every time a payment
          changes status. Verify the signature before trusting a request.
        </p>
      </div>

      <div className="card stack" style={{ gap: 12, borderColor: "rgba(124,58,237,0.35)" }}>
        <h2 className="card-title" style={{ margin: 0 }}>
          Signing secret
        </h2>
        <p className="muted small" style={{ margin: 0 }}>
          Every request carries{" "}
          <code className="mono">X-IgnisPayments-Signature: sha256=&lt;hmac&gt;</code>, an
          HMAC-SHA256 of the raw body using this secret.
        </p>
        <div className="code" style={{ wordBreak: "break-all" }}>{secret || "..."}</div>
        <div className="row">
          <button
            className="btn btn-sm"
            onClick={() => navigator.clipboard?.writeText(secret)}
            disabled={!secret}
          >
            Copy secret
          </button>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">Send a test event</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          We&apos;ll POST a <code className="mono">payment.test</code> payload so you can
          confirm your endpoint verifies the signature correctly.
        </p>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="webhook-callback-url">Callback URL</label>
            <input
              id="webhook-callback-url"
              className="input"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://your-app.com/webhooks/ignispayments"
            />
          </div>
          <button
            className="btn btn-primary"
            onClick={sendTest}
            disabled={testing || !url}
          >
            {testing ? "Sending..." : "Send test"}
          </button>
        </div>
        {result && (
          <div
            className={`alert ${result.ok ? "alert-ok" : "alert-error"}`}
            style={{ marginTop: 14 }}
          >
            {result.text}
          </div>
        )}
      </div>

      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table" aria-label="Webhook deliveries">
          <thead>
            <tr>
              <th scope="col">Event</th>
              <th scope="col">URL</th>
              <th scope="col">Status</th>
              <th scope="col">Attempts</th>
              <th scope="col">Created</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5}>
                  <Loader block label="Loading webhooks" />
                </td>
              </tr>
            ) : deliveries.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  No deliveries yet. They appear here once a payment changes status.
                </td>
              </tr>
            ) : (
              deliveries.map((d) => (
                <tr key={d.id}>
                  <td style={{ fontWeight: 600 }}>{d.event}</td>
                  <td className="muted small" style={{ maxWidth: 240, wordBreak: "break-all" }}>
                    {d.url}
                  </td>
                  <td>
                    {statusBadge(d.status)}
                    {d.status === "failed" && d.error ? (
                      <div className="muted small" style={{ marginTop: 4 }}>{d.error}</div>
                    ) : null}
                  </td>
                  <td className="muted small">
                    {d.attempts}/{d.maxAttempts}
                  </td>
                  <td className="muted small">
                    {new Date(d.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
