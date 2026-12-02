"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader } from "@/components/loader";
import { CROSS_CHAIN_ASSETS } from "@/lib/swap/catalogue";

type Withdrawal = {
  id: string;
  amount: string;
  fee?: string;
  net?: string;
  address: string;
  currency_id?: string;
  network?: string;
  quoted_amount?: string | null;
  status: string;
  txid: string | null;
  note: string | null;
  created_at: string;
  processed_at: string | null;
};

type Data = {
  available: string;
  pending: string;
  lifetime: string;
  withdrawn: string;
  commissionBps?: number;
  withdrawals: Withdrawal[];
};

function trimZeros(v: string): string {
  if (!v.includes(".")) return v;
  return v.replace(/\.?0+$/, "");
}

function short(addr: string): string {
  return addr.length <= 18 ? addr : `${addr.slice(0, 8)}...${addr.slice(-6)}`;
}

function txLink(txid: string): string {
  return `https://bscscan.com/tx/${txid}`;
}

const PAYOUT_ASSETS = [
  { id: "USDT.BEP20", label: "USDT (BEP20) — instant", network: "BEP20", symbol: "USDT" },
  ...CROSS_CHAIN_ASSETS.map((a) => ({
    id: a.id,
    label: `${a.ticker.toUpperCase()} · ${a.name} (${a.network})`,
    network: a.network,
    symbol: a.ticker.toUpperCase(),
  })),
];

function assetSymbol(id: string | undefined): string {
  if (!id || id.toUpperCase() === "USDT.BEP20") return "USDT";
  return id.split(".")[0].toUpperCase();
}

function statusBadge(status: string) {
  if (status === "paid") return <span className="badge badge-live">Paid</span>;
  if (status === "rejected") return <span className="badge badge-dead">Rejected</span>;
  if (status === "failed") return <span className="badge badge-dead">Failed</span>;
  if (status === "processing" || status === "sending") {
    return <span className="badge">Processing</span>;
  }
  return <span className="badge">Queued</span>;
}

export default function InstantWithdrawalsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [address, setAddress] = useState("");
  const [assetId, setAssetId] = useState("USDT.BEP20");
  const [dest, setDest] = useState("");
  const [autoWithdraw, setAutoWithdraw] = useState(false);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string; txid?: string } | null>(
    null,
  );
  const [settingsNotice, setSettingsNotice] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      const [w, p] = await Promise.all([
        fetch("/api/dashboard/withdrawals", { cache: "no-store" }),
        fetch("/api/dashboard/payout", { cache: "no-store" }),
      ]);
      if (w.ok) setData(await w.json());
      if (p.ok) {
        const s = await p.json();
        setAutoWithdraw(Boolean(s.autoWithdraw));
        setAddress((cur) => cur || (s.payoutAddress ?? ""));
        setDest((cur) => cur || (s.payoutAddress ?? ""));
      }
    } catch {
      /* keep the page responsive */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSettingsNotice(null);
    try {
      const res = await fetch("/api/dashboard/payout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payoutAddress: address.trim(), autoWithdraw }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSettingsNotice({ ok: false, text: json.error ?? "Could not save." });
        return;
      }
      setAutoWithdraw(Boolean(json.autoWithdraw));
      setAddress(json.payoutAddress ?? "");
      if (assetId === "USDT.BEP20") setDest(json.payoutAddress ?? "");
      setSettingsNotice({
        ok: true,
        text: json.autoWithdraw
          ? "Saved. Auto-payout is on — your balance is sent automatically."
          : "Payout settings saved.",
      });
    } catch {
      setSettingsNotice({ ok: false, text: "Network error." });
    } finally {
      setSaving(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/dashboard/withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, address: dest.trim(), currencyId: assetId }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({ ok: false, text: json.error ?? "Could not submit withdrawal." });
        return;
      }
      setAmount("");
      const txid = (json.txid as string | null) ?? null;
      setNotice({
        ok: true,
        txid: txid ?? undefined,
        text: txid
          ? "Sent instantly — your withdrawal is on-chain."
          : (json.message as string) ??
            "Withdrawal queued — the transaction id will appear below once it is sent.",
      });
      await load();
    } catch {
      setNotice({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="stack" style={{ gap: 24 }}>
        <h1 className="page-title">Instant Withdrawals</h1>
        <Loader block label="Loading balance" />
      </div>
    );
  }

  const d = data ?? {
    available: "0",
    pending: "0",
    lifetime: "0",
    withdrawn: "0",
    withdrawals: [],
  };

  const selectedAsset =
    PAYOUT_ASSETS.find((a) => a.id === assetId) ?? PAYOUT_ASSETS[0];

  const commissionBps = d.commissionBps ?? 500;
  const commissionPct = trimZeros((commissionBps / 100).toFixed(2));
  const commissionFree = commissionBps === 0;
  const hasAddress = dest.trim().length > 0;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div>
        <h1 className="page-title">Instant Withdrawals</h1>
        <p className="muted small" style={{ margin: "6px 0 0" }}>
          Your balance settles in <b>USDT (BEP20)</b>. Withdraw instantly to a
          BEP20 wallet, or choose any asset from the cross-chain catalogue and the
          gateway converts your USDT at quote time.
        </p>
      </div>

      <div className="stat-grid" style={{ marginTop: 0 }}>
        <div className="card">
          <div className="muted small">Available</div>
          <div style={{ fontSize: 28, fontWeight: 780, marginTop: 4 }}>
            {trimZeros(d.available)} <span style={{ fontSize: 14 }}>USDT</span>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            Ready to withdraw
          </div>
        </div>
        <div className="card">
          <div className="muted small">Pending settlement</div>
          <div style={{ fontSize: 28, fontWeight: 780, marginTop: 4 }}>
            {trimZeros(d.pending)} <span style={{ fontSize: 14 }}>USDT</span>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            Confirming on-chain
          </div>
        </div>
        <div className="card">
          <div className="muted small">Lifetime earned</div>
          <div style={{ fontSize: 28, fontWeight: 780, marginTop: 4 }}>
            {trimZeros(d.lifetime)} <span style={{ fontSize: 14 }}>USDT</span>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            Credited to your balance
          </div>
        </div>
        <div className="card">
          <div className="muted small">Requested</div>
          <div style={{ fontSize: 28, fontWeight: 780, marginTop: 4 }}>
            {trimZeros(d.withdrawn)} <span style={{ fontSize: 14 }}>USDT</span>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            Pending + paid
          </div>
        </div>
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <h2 className="card-title" style={{ margin: 0 }}>
          Fees
        </h2>
        <p className="muted small" style={{ margin: 0 }}>
          Buyers pay the price plus a flat $0.01 network gas fee and a 0.5% swap fee,
          charged in the coin they pay with.{" "}
          {commissionFree ? (
            <>
              Your account is <b>commission-free</b> — the full amount is sent to
              your payout address.
            </>
          ) : (
            <>
              The gateway keeps <b>{commissionPct}%</b> of each withdrawal — the
              rest is sent to your payout address.
            </>
          )}{" "}
          Cross-asset withdrawals also carry the provider&apos;s network and liquidity
          cost, shown in the quote before the order is funded.
        </p>
      </div>

      <form className="card stack" style={{ gap: 14 }} onSubmit={saveSettings}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>
            Payout settings
          </h2>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            Save a <b>USDT-BEP20</b> address to receive withdrawals. Turn on
            auto-payout to have your whole balance sent automatically as soon as it
            clears the $1 minimum — no need to request each time.
          </p>
        </div>

        <div>
          <div className="muted small" style={{ marginBottom: 6 }}>
            Payout address (USDT-BEP20)
          </div>
          <input
            className="input mono"
            aria-label="Payout address (USDT-BEP20)"
            style={{ width: "100%", fontSize: 13 }}
            placeholder="0x..."
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setSettingsNotice(null);
            }}
            autoComplete="off"
            spellCheck={false}
            disabled={saving}
          />
          <div className="muted small" style={{ marginTop: 6 }}>
            USDT on BEP20 (BSC) only. Double-check the address — crypto payouts
            cannot be reversed.
          </div>
        </div>

        <label className="row" style={{ gap: 10, alignItems: "center", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={autoWithdraw}
            onChange={(e) => {
              setAutoWithdraw(e.target.checked);
              setSettingsNotice(null);
            }}
            disabled={saving}
          />
          <span>Pay my balance out automatically (auto-payout)</span>
        </label>

        {settingsNotice && (
          <div className={`alert ${settingsNotice.ok ? "alert-ok" : "alert-error"}`}>
            {settingsNotice.text}
          </div>
        )}

        <div>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={saving}
          >
            {saving ? "Saving..." : "Save payout settings"}
          </button>
        </div>
      </form>

      <form className="card stack" style={{ gap: 14 }} onSubmit={submit}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>
            Withdraw now
          </h2>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            Send your available balance to the payout address above, instantly.
          </p>
        </div>

        <div>
          <div className="muted small" style={{ marginBottom: 6 }}>
            Payout asset
          </div>
          <select
            className="input"
            aria-label="Payout asset"
            value={assetId}
            onChange={(e) => {
              const next = e.target.value;
              setAssetId(next);
              if (next === "USDT.BEP20") setDest(address);
              else setDest("");
            }}
            disabled={busy}
          >
            {PAYOUT_ASSETS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <div className="muted small" style={{ marginTop: 6 }}>
            USDT-BEP20 is sent instantly. Other assets are converted through
            cross-chain routing; the exact received amount is confirmed at quote time.
          </div>
        </div>

        <div>
          <div className="muted small" style={{ marginBottom: 6 }}>
            Destination address ({selectedAsset.network})
          </div>
          <input
            className="input mono"
            aria-label={`Destination address (${selectedAsset.network})`}
            style={{ width: "100%", fontSize: 13 }}
            placeholder={
              assetId === "USDT.BEP20" ? "0x..." : `${selectedAsset.symbol} address`
            }
            value={dest}
            onChange={(e) => {
              setDest(e.target.value);
              setNotice(null);
            }}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
          />
          <div className="muted small" style={{ marginTop: 6 }}>
            Double-check the address and network — crypto payouts cannot be
            reversed.
          </div>
        </div>

        <div className="alert alert-info" style={{ lineHeight: 1.55 }}>
          {hasAddress ? (
            <>
              Paying <b>{assetSymbol(assetId)}</b> to{" "}
              <b className="mono" style={{ wordBreak: "break-all" }}>
                {short(dest.trim())}
              </b>
              .
            </>
          ) : (
            <>
              <b>Enter a destination address.</b> The selected asset is sent on{" "}
              {selectedAsset.network}.
            </>
          )}
        </div>

        <div>
          <div className="muted small" style={{ marginBottom: 6 }}>
            Amount (USDT)
          </div>
          <div className="row" style={{ gap: 8 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="0.00"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setAmount(trimZeros(d.available))}
            >
              Max
            </button>
          </div>
          <div className="muted small" style={{ marginTop: 6 }}>
            Available: {trimZeros(d.available)} USDT · Minimum $1
          </div>
          {Number(amount) > 0 && (
            <div className="muted small" style={{ marginTop: 4 }}>
              {assetId === "USDT.BEP20" ? (
                <>
                  You receive{" "}
                  <b>
                    {trimZeros((Number(amount) * (1 - commissionBps / 10000)).toFixed(6))}{" "}
                    USDT
                  </b>{" "}
                  {commissionFree
                    ? "with no gateway commission."
                    : `after the ${commissionPct}% gateway commission.`}
                </>
              ) : (
                <>
                  You convert{" "}
                  <b>
                    {trimZeros((Number(amount) * (1 - commissionBps / 10000)).toFixed(6))}{" "}
                    USDT
                  </b>{" "}
                  to <b>{assetSymbol(assetId)}</b>; the exact amount is confirmed
                  at quote time.
                </>
              )}
            </div>
          )}
        </div>

        {notice && (
          <div className={`alert ${notice.ok ? "alert-ok" : "alert-error"}`}>
            {notice.text}
            {notice.txid && (
              <div style={{ marginTop: 6 }}>
                <a
                  className="mono"
                  style={{ fontSize: 12, wordBreak: "break-all" }}
                  href={txLink(notice.txid)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {notice.txid}
                </a>
              </div>
            )}
          </div>
        )}

        <div>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={busy || !hasAddress || !amount.trim()}
          >
            {busy ? "Sending..." : "Withdraw now"}
          </button>
        </div>
      </form>

      <div className="card table-wrap" style={{ padding: 0 }}>
        <table className="table" aria-label="Withdrawal history">
          <thead>
            <tr>
              <th scope="col">Requested</th>
              <th scope="col">To</th>
              <th scope="col">Net payout</th>
              <th scope="col">Status</th>
              <th scope="col">Transaction</th>
              <th scope="col">Date</th>
            </tr>
          </thead>
          <tbody>
            {d.withdrawals.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">
                  No withdrawals yet.
                </td>
              </tr>
            ) : (
              d.withdrawals.map((w) => (
                <tr key={w.id}>
                  <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                    {trimZeros(w.amount)} USDT
                  </td>
                  <td className="mono small" style={{ wordBreak: "break-all", maxWidth: 220 }}>
                    {short(w.address)}
                    <div className="muted small" style={{ marginTop: 2 }}>
                      {w.currency_id ?? "USDT.BEP20"}
                      {w.network ? ` · ${w.network}` : ""}
                    </div>
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {w.quoted_amount
                      ? `${trimZeros(w.quoted_amount)} ${assetSymbol(w.currency_id)}`
                      : w.net
                        ? `${trimZeros(w.net)} USDT`
                        : "—"}
                    {w.fee ? (
                      <div className="muted small" style={{ marginTop: 2 }}>
                        fee {trimZeros(w.fee)} USDT
                      </div>
                    ) : null}
                  </td>
                  <td>
                    {statusBadge(w.status)}
                    {w.note ? (
                      <div className="muted small" style={{ marginTop: 4 }}>
                        {w.note}
                      </div>
                    ) : null}
                  </td>
                  <td className="mono small" style={{ wordBreak: "break-all", maxWidth: 160 }}>
                    {w.txid ? (
                      (w.currency_id ?? "USDT.BEP20").toUpperCase() === "USDT.BEP20" ? (
                        <a
                          href={txLink(w.txid)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={w.txid}
                        >
                          {short(w.txid)}
                        </a>
                      ) : (
                        <span title={w.txid}>{short(w.txid)}</span>
                      )
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                    {new Date(w.created_at).toLocaleString()}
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
