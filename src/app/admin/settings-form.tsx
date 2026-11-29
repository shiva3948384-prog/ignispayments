"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AdminSettingsForm({
  payoutAddress,
  swapFeeBps,
}: {
  payoutAddress: string | null;
  swapFeeBps: number;
}) {
  const router = useRouter();
  const [address, setAddress] = useState(payoutAddress ?? "");
  const [feePct, setFeePct] = useState(String(swapFeeBps / 100));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const pct = Number(feePct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 20) {
      setMsg({ ok: false, text: "Swap fee must be between 0% and 20%." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const payload: { swapFeeBps: number; payoutAddress?: string } = {
        // Percent -> basis points (1% = 100 bps).
        swapFeeBps: Math.round(pct * 100),
      };
      // Only send the address when one is present, so changing just the fee
      // never fails on an unset payout address.
      if (address.trim()) payload.payoutAddress = address.trim();

      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      // Tolerate a non-JSON body (e.g. a 5xx) instead of misreporting it as a
      // network failure.
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({
          ok: false,
          text:
            json.error ??
            `Could not save (server returned ${res.status}). Please retry.`,
        });
        return;
      }
      setAddress(json.payoutAddress ?? "");
      setFeePct(String((json.swapFeeBps ?? 0) / 100));
      setMsg({ ok: true, text: "Saved." });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Network error. Check your connection and retry." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={save}>
      <div>
        <div className="muted small" style={{ marginBottom: 6 }}>
          Your USDT BEP20 payout address
        </div>
        <input
          className="input mono"
          style={{ width: "100%", fontSize: 13 }}
          placeholder="0x..."
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="muted small" style={{ marginTop: 6 }}>
          USDT-BEP20 deposits are consolidated here. Withdrawals are paid from
          this address, so keep a little BNB in it for gas.
        </div>
      </div>

      <div>
        <div className="muted small" style={{ marginBottom: 6 }}>
          Swap fee, charged to the buyer (%)
        </div>
        <input
          className="input"
          style={{ width: 160 }}
          inputMode="decimal"
          value={feePct}
          onChange={(e) => setFeePct(e.target.value)}
        />
        <div className="muted small" style={{ marginTop: 6 }}>
          Added to every non-USDT coin the buyer pays with, on top of the flat $0.01
          network gas fee. It covers converting that coin back to USDT-BEP20.
          The gateway also keeps <b>5% of each withdrawal</b>.
        </div>
      </div>

      {msg && (
        <div className={`alert ${msg.ok ? "alert-ok" : "alert-error"}`}>{msg.text}</div>
      )}

      <div>
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>
          {busy ? "Saving..." : "Save settlement settings"}
        </button>
      </div>
    </form>
  );
}