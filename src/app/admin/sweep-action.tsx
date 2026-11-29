"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Force one invoice's deposit out now, bypassing the auto-sweep minimum. */
export function SweepAction({ paymentId }: { paymentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/sweep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId }),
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
    <div className="stack" style={{ gap: 4, alignItems: "flex-end" }}>
      <button className="btn btn-sm" type="button" onClick={run} disabled={busy}>
        {busy ? "Sweeping..." : "Sweep"}
      </button>
      {err && (
        <span className="muted small" style={{ maxWidth: 160 }}>
          {err}
        </span>
      )}
    </div>
  );
}
