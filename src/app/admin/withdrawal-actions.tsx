"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function WithdrawalActions({
  id,
  canPay = false,
}: {
  id: string;
  canPay?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [txid, setTxid] = useState("");
  const [err, setErr] = useState<string | null>(null);

  async function act(action: "paid" | "rejected" | "pay") {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action, txid: txid.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? json.reason ?? "Failed.");
        return;
      }
      if (json.reason && !String(json.reason).includes("processing")) {
        setErr(String(json.reason));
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
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {canPay && (
          <button
            className="btn btn-sm"
            type="button"
            onClick={() => act("pay")}
            disabled={busy}
          >
            Pay via ChangeNOW
          </button>
        )}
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