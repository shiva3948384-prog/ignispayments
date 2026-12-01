"use client";

import { useMemo, useState } from "react";

import type { CrossChainAsset } from "@/lib/swap/catalogue";

const PAGE = 48;

export function CrossChainCatalogue({ assets }: { assets: CrossChainAsset[] }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter(
      (a) =>
        a.ticker.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.network.toLowerCase().includes(q),
    );
  }, [assets, query]);

  const shown = filtered.slice(0, limit);

  return (
    <div>
      <div className="row" style={{ gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <input
          className="input"
          style={{ maxWidth: 360 }}
          placeholder={`Search ${assets.length} asset/network pairs...`}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(PAGE);
          }}
          aria-label="Search catalogue assets"
        />
        <span className="muted small">
          {filtered.length === assets.length
            ? `${assets.length} pairs`
            : `${filtered.length} of ${assets.length} pairs`}
        </span>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Asset</th>
              <th>Name</th>
              <th>Network</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.id}>
                <td>
                  <b className="mono">{a.ticker.toUpperCase()}</b>
                </td>
                <td>{a.name}</td>
                <td className="mono">{a.network}</td>
                <td>
                  <span className="chip" style={{ fontSize: 12 }}>
                    Catalogue · activation pending
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {shown.length === 0 && (
        <p className="muted small" style={{ marginTop: 12 }}>
          No asset matches &ldquo;{query}&rdquo;.
        </p>
      )}

      {shown.length < filtered.length && (
        <div style={{ marginTop: 16 }}>
          <button
            type="button"
            className="btn"
            onClick={() => setLimit((n) => n + PAGE * 2)}
          >
            Show more ({filtered.length - shown.length} remaining)
          </button>
        </div>
      )}
    </div>
  );
}
