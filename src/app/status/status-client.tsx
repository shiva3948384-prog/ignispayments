"use client";

import { useEffect, useState } from "react";

type Pill = "ok" | "degraded" | "down" | "unknown";

type Probe = {
  api: Pill;
  db: Pill;
  detail: string;
  latencyMs: number | null;
  uptimeS: number | null;
};

const PILL_CLASS: Record<Pill, string> = {
  ok: "status-pill status-ok",
  degraded: "status-pill status-degraded",
  down: "status-pill status-down",
  unknown: "status-pill status-unknown",
};

const PILL_LABEL: Record<Pill, string> = {
  ok: "Operational",
  degraded: "Degraded",
  down: "Down",
  unknown: "Unknown",
};

function StatusPill({ state }: { state: Pill }) {
  return (
    <span className={PILL_CLASS[state]}>
      <i />
      {PILL_LABEL[state]}
    </span>
  );
}

/**
 * The status board polls our own public probes from the browser. It reports only
 * what those probes actually return — it never invents uptime percentages. When
 * a signal is not available it shows "Unknown" rather than a green light.
 */
export function StatusBoard() {
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [probe, setProbe] = useState<Probe>({
    api: "unknown",
    db: "unknown",
    detail: "",
    latencyMs: null,
    uptimeS: null,
  });

  useEffect(() => {
    let cancelled = false;

    async function run() {
      setLoading(true);
      let api: Pill = "down";
      let db: Pill = "down";
      let detail = "";
      let latencyMs: number | null = null;
      let uptimeS: number | null = null;

      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        const json = (await res.json()) as {
          status?: string;
          db?: string;
          latency_ms?: number;
          uptime_s?: number;
        };
        db = json.db === "up" ? "ok" : "down";
        latencyMs = typeof json.latency_ms === "number" ? json.latency_ms : null;
        uptimeS = typeof json.uptime_s === "number" ? json.uptime_s : null;
        detail = res.ok ? "" : `health check returned HTTP ${res.status}`;
      } catch {
        db = "down";
        detail = "could not reach the health probe";
      }

      try {
        const res = await fetch("/api/v1/status", { cache: "no-store" });
        api = res.ok ? "ok" : "degraded";
      } catch {
        api = "down";
      }

      if (!cancelled) {
        setProbe({ api, db, detail, latencyMs, uptimeS });
        setCheckedAt(new Date().toISOString());
        setLoading(false);
      }
    }

    void run();
    const id = setInterval(run, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  // Derive composite states from the two real probes only.
  const checkout: Pill = probe.api === "ok" && probe.db === "ok" ? "ok" : "degraded";
  const webhooks: Pill = probe.db === "ok" ? "ok" : "degraded";

  return (
    <>
      <div className="between" style={{ marginTop: 22, alignItems: "baseline" }}>
        <span className="muted small">
          {loading
            ? "Checking services…"
            : `Last checked: ${checkedAt ? new Date(checkedAt).toLocaleString() : "—"}`}
        </span>
        {probe.latencyMs !== null ? (
          <span className="muted small mono">db latency {probe.latencyMs} ms</span>
        ) : null}
      </div>

      <div className="status-grid">
        <div className="status-card">
          <div className="sc-head">
            <span className="sc-name">Website &amp; dashboard</span>
            <StatusPill state="ok" />
          </div>
          <span className="sc-note">
            Operational — this page was served by the running application.
          </span>
        </div>

        <div className="status-card">
          <div className="sc-head">
            <span className="sc-name">Public API</span>
            <StatusPill state={probe.api} />
          </div>
          <span className="sc-note">
            <code className="mono">GET /api/v1/status</code> reachability check.
          </span>
        </div>

        <div className="status-card">
          <div className="sc-head">
            <span className="sc-name">Database</span>
            <StatusPill state={probe.db} />
          </div>
          <span className="sc-note">
            Time-boxed connection probe via <code className="mono">/api/health</code>.
            {probe.detail ? ` ${probe.detail}.` : ""}
          </span>
        </div>

        <div className="status-card">
          <div className="sc-head">
            <span className="sc-name">Checkout</span>
            <StatusPill state={checkout} />
          </div>
          <span className="sc-note">
            Derived from API + database availability.
          </span>
        </div>

        <div className="status-card">
          <div className="sc-head">
            <span className="sc-name">Webhook delivery</span>
            <StatusPill state={webhooks} />
          </div>
          <span className="sc-note">
            Queue-backed — delivery requires a reachable database.
          </span>
        </div>

        <div className="status-card">
          <div className="sc-head">
            <span className="sc-name">Chain watcher &amp; conversions</span>
            <StatusPill state="unknown" />
          </div>
          <span className="sc-note">
            No public telemetry endpoint exposes background-worker health yet.
          </span>
        </div>
      </div>

      {probe.uptimeS !== null ? (
        <p className="muted small" style={{ marginTop: 14 }}>
          Current worker process uptime: {probe.uptimeS}s.
        </p>
      ) : null}
    </>
  );
}
