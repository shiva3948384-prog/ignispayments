"use client";

import { useState } from "react";

function trimZeros(v: string): string {
  if (!v.includes(".")) return v;
  return v.replace(/\.?0+$/, "");
}

/**
 * Per-merchant underpayment tolerance. If a buyer sends at least
 * (amount − tolerance) the invoice is accepted instead of being stuck in
 * "partially paid"; below that the buyer is asked for the remainder.
 */
export function ToleranceForm({ initial }: { initial: string }) {
  const [value, setValue] = useState(trimZeros(initial || "0"));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/dashboard/tolerance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toleranceUsd: value.trim() || "0" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ ok: false, text: json.error ?? "Could not save." });
        return;
      }
      setValue(trimZeros(json.toleranceUsd ?? "0"));
      setNotice({ ok: true, text: "Tolerance saved." });
    } catch {
      setNotice({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  const example =
    Number(value) > 0
      ? `A $1.00 invoice is accepted from $${(1 - Number(value)).toFixed(2)} up.`
      : "The exact amount is required.";

  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={save}>
      <div>
        <h2 className="card-title" style={{ margin: 0 }}>
          Payment tolerance
        </h2>
        <p className="muted small" style={{ margin: "6px 0 0" }}>
          How much a buyer is allowed to underpay and still have the payment
          accepted in full. Below this they are asked to send the rest.
        </p>
      </div>

      <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="muted small" style={{ marginBottom: 6 }}>
            Tolerance (USD)
          </div>
          <input
            className="input"
            aria-label="Tolerance (USD)"
            inputMode="decimal"
            placeholder="0.00"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setNotice(null);
            }}
            disabled={busy}
          />
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Saving..." : "Save"}
        </button>
      </div>

      <div className="muted small">{example}</div>

      {notice && (
        <div className={`alert ${notice.ok ? "alert-ok" : "alert-error"}`}>
          {notice.text}
        </div>
      )}
    </form>
  );
}
