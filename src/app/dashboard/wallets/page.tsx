"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Loader } from "@/components/loader";

type Wallet = {
  id: string;
  symbol: string;
  name: string;
  network: string;
  logo: string;
  address: string | null;
  path: string | null;
  error: string | null;
};

export default function WalletsPage() {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/dashboard/wallets", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => setWallets(d.wallets ?? []))
      .catch(() => setError("Could not load wallet addresses. Please refresh."))
      .finally(() => setLoading(false));
  }, []);

  async function copy(id: string, addr: string) {
    await navigator.clipboard?.writeText(addr);
    setCopied(id);
    setTimeout(() => setCopied(null), 1500);
  }

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div>
        <h1 className="page-title">Wallets</h1>
        <p className="muted small" style={{ margin: "6px 0 0", maxWidth: 660, lineHeight: 1.6 }}>
          These addresses are derived from your master seed. Every new payment
          gets its own fresh address (index 0 is shown below as a reference —
          actual invoices use increasing indices). Funds always settle directly
          to your wallet — the gateway never holds them.
        </p>
      </div>

      {error && (
        <div className="card">
          <p className="muted small" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        </div>
      )}

      {loading ? (
        <div className="card">
          <Loader block label="Loading addresses" />
        </div>
      ) : (
        <div className="grid-2">
          {wallets.map((w) => (
            <div className="card" key={w.id} style={{ padding: 18 }}>
              <div className="row" style={{ marginBottom: 12 }}>
                <div
                  className="avatar"
                  style={{ width: 38, height: 38, borderRadius: "50%", overflow: "hidden" }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={w.logo} alt={w.symbol} width={38} height={38} />
                </div>
                <div>
                  <div style={{ fontWeight: 700 }}>{w.symbol}</div>
                  <div className="muted small">
                    {w.name} · {w.network}
                  </div>
                </div>
                <span className="badge badge-live" style={{ marginLeft: "auto" }}>
                  Mainnet
                </span>
              </div>

              {w.address ? (
                <>
                  <div className="code" style={{ fontSize: 12.5 }}>
                    {w.address}
                  </div>
                  <div className="between" style={{ marginTop: 10 }}>
                    <span className="muted small mono">{w.path}</span>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => copy(w.id, w.address!)}
                    >
                      {copied === w.id ? (
                        <>
                          <Icon name="check" size={14} /> Copied
                        </>
                      ) : (
                        "Copy"
                      )}
                    </button>
                  </div>
                </>
              ) : (
                <div className="alert alert-warn">{w.error}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}