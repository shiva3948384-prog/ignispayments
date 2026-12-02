import Link from "next/link";
import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { getMerchantSettlement } from "@/lib/settlement";
import { Icon, type IconName } from "@/components/icons";
import { ToleranceForm } from "./tolerance-form";

const DAY = 24 * 60 * 60 * 1000;

type RecentPayment = {
  id: string;
  symbol: string;
  network: string;
  amount: string;
  amountReceived: string;
  status: string;
  createdAt: Date;
  orderId: string | null;
  payinSymbol?: string | null;
  payinNetwork?: string | null;
  payinAmount?: string | null;
};

function statusClass(status: string): string {
  if (["confirmed", "finished"].includes(status)) return "badge badge-live";
  if (["expired", "failed", "cancelled", "underpaid", "refunded"].includes(status))
    return "badge badge-dead";
  if (["overpaid", "partially_paid"].includes(status)) return "badge badge-warn";
  return "badge";
}

function trimAmount(n: string): string {
  return n.includes(".") ? n.replace(/0+$/, "").replace(/\.$/, "") : n;
}

/** Bucket payments into the last 7 (and previous 7) calendar days, UTC. */
function buildVolume(recent: RecentPayment[]) {
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const weekStart = today - 6 * DAY;
  const prevStart = today - 13 * DAY;

  const daily = Array.from({ length: 7 }, () => 0);
  let thisWeek = 0;
  let prevWeek = 0;

  for (const p of recent) {
    const t = p.createdAt.getTime();
    if (t >= weekStart && t < today + DAY) {
      const idx = Math.min(6, Math.max(0, Math.floor((t - weekStart) / DAY)));
      daily[idx] += 1;
      thisWeek += 1;
    } else if (t >= prevStart && t < weekStart) {
      prevWeek += 1;
    }
  }

  const max = Math.max(1, ...daily);
  const x = (i: number) => (i * 320) / 6;
  const y = (v: number) => 74 - (v / max) * 60;

  const line = daily
    .map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)
    .join(" ");
  const area = `${line} L320 84 L0 84 Z`;

  const delta =
    prevWeek > 0 ? Math.round(((thisWeek - prevWeek) / prevWeek) * 100) : null;

  return { daily, thisWeek, prevWeek, line, area, delta };
}

export default async function DashboardPage() {
  const merchant = await getCurrentMerchant();
  if (!merchant) return null; // layout handles redirect

  const since = new Date(Date.now() - 14 * DAY);

  const [keyCount, paymentCount, finishedCount, recent, settlement] = await Promise.all([
    prisma.apiKey.count({
      where: { merchantId: merchant.id, revoked: false },
    }),
    prisma.payment.count({ where: { merchantId: merchant.id } }),
    prisma.payment.count({
      where: { merchantId: merchant.id, status: "finished" },
    }),
    prisma.payment
      .findMany({
        where: { merchantId: merchant.id, createdAt: { gte: since } },
        orderBy: { createdAt: "desc" },
        take: 1000,
        select: {
          id: true,
          symbol: true,
          network: true,
          amount: true,
          amountReceived: true,
          status: true,
          createdAt: true,
          orderId: true,
          payinSymbol: true,
          payinNetwork: true,
          payinAmount: true,
        },
      })
      .catch(() => [] as RecentPayment[]),
    getMerchantSettlement(merchant.id).catch(() => null),
  ]);

  const volume = buildVolume(recent as RecentPayment[]);
  const settledRate =
    paymentCount === 0 ? 0 : Math.round((finishedCount / paymentCount) * 100);
  const latest = (recent as RecentPayment[]).slice(0, 6);

  const cards: { label: string; value: string; note: string; icon: IconName }[] = [
    {
      label: "Volume",
      value: volume.thisWeek.toLocaleString(),
      note: "Payments · last 7 days",
      icon: "chart",
    },
    {
      label: "Payments",
      value: paymentCount.toLocaleString(),
      note: `${keyCount} active API key${keyCount === 1 ? "" : "s"}`,
      icon: "receipt",
    },
    {
      label: "Settled",
      value: `${settledRate}%`,
      note: `${finishedCount.toLocaleString()} completed`,
      icon: "shield",
    },
  ];

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="ov-head">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            Welcome back, <b>{merchant.name?.trim() || merchant.email}</b>
          </p>
        </div>
        <Link className="btn btn-primary btn-sm" href="/dashboard/api-keys">
          Manage API key
        </Link>
      </div>

      <div className="card between" style={{ alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <div>
          <div className="muted small">Available balance</div>
          <div style={{ fontSize: 32, fontWeight: 780, marginTop: 2 }}>
            {trimAmount(settlement?.available ?? "0")}{" "}
            <span style={{ fontSize: 15, fontWeight: 600 }}>USDT</span>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            Pending {trimAmount(settlement?.pending ?? "0")} · Lifetime{" "}
            {trimAmount(settlement?.lifetime ?? "0")} USDT
          </div>
        </div>
        <Link className="btn btn-primary" href="/dashboard/sweep">
          Instant withdrawal
        </Link>
      </div>

      <div className="tile-grid">
        {cards.map((c, i) => (
          <div
            className="tile"
            key={c.label}
            style={{ animationDelay: `${0.05 * (i + 1)}s` }}
          >
            <div className="tile-ico" aria-hidden>
              <Icon name={c.icon} size={20} />
            </div>
            <div className="tile-n">{c.value}</div>
            <div className="tile-l">{c.label}</div>
            <div className="tile-note">{c.note}</div>
          </div>
        ))}
      </div>

      <div className="ov-chart">
        <div className="ov-chart-head">
          <span className="ov-chart-title">
            <Icon name="chart" size={15} /> Volume · last 7 days
          </span>
          {volume.delta === null ? (
            <span className="muted small">
              {volume.thisWeek.toLocaleString()} this week
            </span>
          ) : (
            <span
              className={`ov-delta ${volume.delta > 0 ? "up" : volume.delta < 0 ? "down" : "flat"}`}
            >
              {volume.delta > 0 ? (
                <Icon name="arrowUpRight" size={14} />
              ) : null}
              {volume.delta > 0 ? "+" : ""}
              {volume.delta}% vs last week
            </span>
          )}
        </div>
        <svg
          viewBox="0 0 320 84"
          preserveAspectRatio="none"
          className="ov-chart-svg"
          role="img"
          aria-label={`${volume.thisWeek} payments in the last 7 days`}
        >
          <defs>
            <linearGradient id="ovArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#7c3aed" stopOpacity="0.34" />
              <stop offset="1" stopColor="#7c3aed" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={volume.area} fill="url(#ovArea)" />
          <path
            d={volume.line}
            fill="none"
            stroke="#7c3aed"
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="panel">
        <div className="between" style={{ alignItems: "center", marginBottom: 6 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Recent payments
          </h2>
          <Link className="btn btn-sm btn-ghost" href="/dashboard/payments">
            View all
          </Link>
        </div>

        {latest.length === 0 ? (
          <div className="ov-empty">
            <div className="pay-empty-ico" aria-hidden style={{ margin: "0 auto 12px" }}>
              <Icon name="receipt" size={22} />
            </div>
            <p style={{ margin: "0 0 14px" }}>
              No payments yet. Create one with your API key and it will show up
              here with live status.
            </p>
            <Link className="btn btn-primary btn-sm" href="/docs#create-payment">
              Create a payment
            </Link>
          </div>
        ) : (
          <div className="ov-list">
            {latest.map((p) => {
              const sym = p.payinSymbol ?? p.symbol;
              const net = p.payinNetwork ? p.payinNetwork.toUpperCase() : p.network;
              const amt = p.payinAmount ?? p.amount;
              return (
                <Link
                  className="ov-row"
                  key={p.id}
                  href={`/pay/${p.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {p.payinSymbol ? (
                    <span
                      aria-hidden
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: "50%",
                        background: "#e9e5f6",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 12,
                        fontWeight: 700,
                      }}
                    >
                      {sym.slice(0, 1)}
                    </span>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`/coins/${p.symbol.toLowerCase()}.svg`}
                      alt={p.symbol}
                      width={30}
                      height={30}
                    />
                  )}
                  <div className="ov-row-meta">
                    <span className="ov-row-sym">{sym}</span>
                    <span className="ov-row-net">
                      {net}
                      {p.orderId ? ` · ${p.orderId}` : ""}
                    </span>
                  </div>
                  <span className="ov-row-amt">
                    {trimAmount(amt)} <small>{sym}</small>
                  </span>
                  <span className={statusClass(p.status)}>{p.status}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      <ToleranceForm initial={merchant.toleranceUsd ?? "0"} />
    </div>
  );
}