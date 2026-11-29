"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export type RefundablePayment = {
  id: string;
  orderId: string | null;
  symbol: string;
  remaining: string;
  /** The buyer's saved USDT-BEP20 refund address, when they supplied one. */
  refundAddress: string | null;
};

export function RefundForm({ payments }: { payments: RefundablePayment[] }) {
  const router = useRouter();
  const [paymentId, setPaymentId] = useState(payments[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [address, setAddress] = useState(payments[0]?.refundAddress ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const selected = payments.find((p) => p.id === paymentId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!paymentId) {
      setMsg({ ok: false, text: "Choose a payment to refund." });
      return;
    }
    if (!address.trim()) {
      setMsg({ ok: false, text: "Enter the buyer's USDT BEP20 address." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/dashboard/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payment_id: paymentId,
          amount: amount.trim() || undefined,
          address: address.trim(),
          reason: reason.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ ok: false, text: json.error ?? "Could not create the refund." });
        return;
      }
      setAmount("");
      setReason("");
      setMsg({ ok: true, text: "Refund requested. We will process it shortly." });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Network error. Please retry." });
    } finally {
      setBusy(false);
    }
  }

  if (payments.length === 0) {
    return (
      <p className="muted small">
        No paid invoices with a refundable balance yet.
      </p>
    );
  }

  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={submit}>
      <label className="stack" style={{ gap: 6 }}>
        <span className="muted small">Payment</span>
        <select
          className="input"
          value={paymentId}
          onChange={(e) => {
            setPaymentId(e.target.value);
            // Prefill the buyer's saved refund address when they supplied one.
            const next = payments.find((p) => p.id === e.target.value);
            if (next?.refundAddress) setAddress(next.refundAddress);
          }}
        >
          {payments.map((p) => (
            <option key={p.id} value={p.id}>
              {p.orderId ? `${p.orderId} · ` : ""}
              {p.id.slice(0, 12)}… · {p.remaining} USDT available
            </option>
          ))}
        </select>
      </label>

      <label className="stack" style={{ gap: 6 }}>
        <span className="muted small">
          Amount (USDT) — leave blank to refund{" "}
          {selected ? `${selected.remaining} USDT` : "the full balance"}
        </span>
        <input
          className="input mono"
          inputMode="decimal"
          placeholder={selected?.remaining ?? ""}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          autoComplete="off"
        />
      </label>

      <label className="stack" style={{ gap: 6 }}>
        <span className="muted small">Buyer&apos;s USDT BEP20 address</span>
        <input
          className="input mono"
          placeholder="0x…"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        {selected?.refundAddress && (
          <span className="muted small">
            Prefilled from the USDT-BEP20 address the buyer saved on checkout.
          </span>
        )}
      </label>

      <label className="stack" style={{ gap: 6 }}>
        <span className="muted small">Reason (optional)</span>
        <input
          className="input"
          placeholder="Order cancelled, duplicate charge…"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>

      <div className="row" style={{ gap: 10 }}>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Requesting…" : "Request refund"}
        </button>
        {msg && (
          <span
            className="small"
            style={{ color: msg.ok ? "var(--green, #3fbf7f)" : "var(--danger, #f0616d)" }}
          >
            {msg.text}
          </span>
        )}
      </div>

      <p className="muted small" style={{ margin: 0 }}>
        Refunds are paid in USDT-BEP20 by the operator. The amount is reserved
        from your available balance immediately; it becomes available for
        withdrawal again if the request is rejected.
      </p>
    </form>
  );
}