"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader } from "@/components/loader";

type ApiKeyRow = {
  id: string;
  label: string;
  keyLast4: string;
  revoked: boolean;
  createdAt: string;
  lastUsedAt: string | null;
};

export default function ApiKeyPage() {
  const [key, setKey] = useState<ApiKeyRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/keys");
    const data = await res.json();
    if (res.ok) setKey((data.keys ?? [])[0] ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function generate() {
    if (
      key &&
      !confirm("Regenerate your API key? The current key stops working immediately.")
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Default" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not generate a key");
        return;
      }
      setNewKey(data.key.apiKey);
      setCopied(false);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div>
        <h1 className="page-title">API key</h1>
        <p className="muted small" style={{ margin: "6px 0 0" }}>
          One key authenticates every request from your backend. Keep it private —
          the full key is shown only once.
        </p>
      </div>

      {newKey && (
        <div className="card stack" style={{ borderColor: "rgba(124,58,237,0.35)" }}>
          <div className="alert alert-ok">
            Your new API key is ready. Copy it now — you won&apos;t see it again.
          </div>
          <div className="stack" style={{ gap: 8 }}>
            <span className="muted small">API key</span>
            <div className="code">{newKey}</div>
          </div>
          <div className="row">
            <button
              className="btn btn-sm"
              onClick={() => {
                navigator.clipboard?.writeText(newKey);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy key"}
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => setNewKey(null)}>
              Done
            </button>
          </div>
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="card">
          <Loader block label="Loading API key" />
        </div>
      ) : (
        <div className="card stack" style={{ gap: 16 }}>
          <div className="between" style={{ alignItems: "center" }}>
            <div className="stack" style={{ gap: 6 }}>
              <span className="muted small">Active key</span>
              <span className="key-chip">
                {key ? `igp_live_••••${key.keyLast4}` : "No key generated yet"}
              </span>
            </div>
            {key && <span className="badge badge-live">Active</span>}
          </div>

          {key && (
            <p className="muted small" style={{ margin: 0 }}>
              Created {new Date(key.createdAt).toLocaleDateString()}
              {key.lastUsedAt
                ? ` · last used ${new Date(key.lastUsedAt).toLocaleDateString()}`
                : ""}
            </p>
          )}

          <button
            className="btn btn-primary"
            onClick={generate}
            disabled={busy}
            style={{ alignSelf: "flex-start" }}
          >
            {busy ? "Working..." : key ? "Regenerate key" : "Generate key"}
          </button>

          <div className="alert alert-warn">
            The full key is shown only once. If you lose it, regenerate a new one —
            the old key stops working.
          </div>
        </div>
      )}
    </div>
  );
}