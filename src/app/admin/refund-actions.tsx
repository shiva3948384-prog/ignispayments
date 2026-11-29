"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function RefundActions({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [txid, setTxid] = useState("");
  const [err, setErr] = useState<string | null>(null);

  async function act(action: "paid" | "rejected") {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, txid: txid.trim() || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json.error ?? "Failed.");
        return;
      }
      router.refresh();
    } catch {
      setErr("Network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 6, minWidth: 170 }}>
      <input
        className="input mono"
        style={{ fontSize: 12 }}
        placeholder="txid (optional)"
        value={txid}
        onChange={(e) => setTxid(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-sm btn-primary"
          type="button"
          onClick={() => act("paid")}
          disabled={busy}
        >
          Mark paid
        </button>
        <button
          className="btn btn-sm btn-ghost"
          type="button"
          onClick={() => act("rejected")}
          disabled={busy}
        >
          Reject
        </button>
      </div>
      {err && <span className="muted small">{err}</span>}
    </div>
  );
}