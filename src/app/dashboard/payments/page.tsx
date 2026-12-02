import Link from "next/link";
import { getCurrentMerchant } from "@/lib/session";
import {
  listMerchantPayments,
  searchMerchantPayments,
} from "@/lib/payments";
import { CopyId } from "@/components/copy-id";
import { Icon } from "@/components/icons";
import { syncPaymentsDue } from "@/lib/watcher/check";

function statusClass(status: string): string {
  if (["confirmed", "finished"].includes(status)) return "badge badge-live";
  if (["expired", "failed", "cancelled", "underpaid", "refunded"].includes(status))
    return "badge badge-dead";
  if (["overpaid", "partially_paid"].includes(status)) return "badge badge-warn";
  return "badge";
}

function shortRef(id: string): string {
  return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

function trimAmount(n: string): string {
  return n.includes(".") ? n.replace(/0+$/, "").replace(/\.$/, "") : n;
}

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const merchant = await getCurrentMerchant();
  if (!merchant) return null;

  const params = await searchParams;
  const query = (params.q ?? "").trim();

  const payments = query
    ? await searchMerchantPayments(merchant.id, query)
    : await listMerchantPayments(merchant.id);

  // Opening the dashboard re-reads open invoices on-chain (throttled + bounded),
  // so a payment the buyer paid and then closed their tab on still shows up
  // here — the same "check while someone is looking" model as the checkout,
  // with no always-on watcher.
  const refreshed = await syncPaymentsDue(payments);
  const rows = payments.map((p) => {
    const fresh = refreshed.get(p.id);
    return fresh ? { ...p, ...fresh } : p;
  });

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="dash-head">
        <div>
          <h1 className="page-title">Payments</h1>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            Every payment request created through your API. Search by reference,
            order code, deposit address or transaction id. Statuses are refreshed
            on-chain whenever you open this page. Confirmed deposits settle to
            your balance automatically — withdraw it from the Instant Withdrawals
            page.
          </p>
        </div>
        <Link className="btn btn-sm" href="/docs#create-payment">
          Create via API
        </Link>
      </div>

      <form className="card" method="get" style={{ padding: 14 }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <input
            className="input"
            type="search"
            name="q"
            defaultValue={query}
            placeholder="Search reference, order code, address or txid…"
            style={{ flex: "1 1 260px", minWidth: 220 }}
            aria-label="Search payments"
          />
          <button className="btn btn-sm btn-primary" type="submit">
            Search
          </button>
          {query ? (
            <Link className="btn btn-sm btn-ghost" href="/dashboard/payments">
              Clear
            </Link>
          ) : null}
        </div>
        {query ? (
          <p className="muted small" style={{ margin: "10px 0 0" }}>
            {payments.length} result{payments.length === 1 ? "" : "s"} for{" "}
            <b className="mono">{query}</b> (latest 50 shown).
          </p>
        ) : null}
      </form>

      {payments.length === 0 ? (
        <div className="card pay-empty">
          <div className="pay-empty-ico" aria-hidden>
            <Icon name="receipt" size={26} />
          </div>
          <h2 className="card-title" style={{ margin: 0 }}>
            {query ? "No matches" : "No payments yet"}
          </h2>
          <p className="muted small" style={{ margin: 0, maxWidth: 430, lineHeight: 1.6 }}>
            {query ? (
              <>No payment matches “{query}”. Try a different reference, order code or address.</>
            ) : (
              <>Create your first payment with the API — it will appear here with live status and a one-click withdrawal.</>
            )}
          </p>
          {!query && (
            <Link className="btn btn-primary btn-sm" href="/docs#create-payment">
              Create a payment
            </Link>
          )}
        </div>
      ) : (
        <div className="pay-list">
          {rows.map((p, i) => {
            const mismatched = ["overpaid", "underpaid", "partially_paid"].includes(
              p.status,
            );
            const paySymbol = p.payinSymbol ?? p.symbol;
            const payAmount = p.payinAmount ?? p.amount;
            const payNetwork = p.payinNetwork ? p.payinNetwork.toUpperCase() : p.network;
            return (
              <article
                className="pay-card"
                key={p.id}
                style={{ animationDelay: `${Math.min(i, 10) * 0.04}s` }}
              >
                <div className="pay-card-top">
                  <span className="pay-coin">
                    {p.payinSymbol ? (
                      <span
                        aria-hidden
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: "50%",
                          background: "#e9e5f6",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        {paySymbol.slice(0, 1)}
                      </span>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/coins/${p.symbol.toLowerCase()}.svg`}
                        alt={p.symbol}
                        width={26}
                        height={26}
                      />
                    )}
                  </span>
                  <div>
                    <div className="pay-sym">{paySymbol}</div>
                    <div className="pay-net">{payNetwork}</div>
                  </div>
                  <span className={statusClass(p.status)} style={{ marginLeft: "auto" }}>
                    {p.status}
                  </span>
                </div>

                <div className="pay-amt">
                  {trimAmount(payAmount)} <small>{paySymbol}</small>
                  {p.payinSymbol ? (
                    <div className="pay-rcvd">
                      credits {trimAmount(p.amountReceived || p.amount)} USDT
                    </div>
                  ) : null}
                  {mismatched && (
                    <div className="pay-rcvd">received {trimAmount(p.amountReceived)}</div>
                  )}
                </div>

                <div className="pay-meta">
                  <div className="pay-meta-row">
                    <span className="k">Order code</span>
                    <span className="v mono">{p.orderId ?? shortRef(p.id)}</span>
                  </div>
                  <div className="pay-meta-row">
                    <span className="k">Reference</span>
                    <span className="v">
                      <CopyId value={p.id} kind="Payment reference" />
                    </span>
                  </div>
                </div>

                <div className="pay-foot">
                  <span className="muted small">{p.createdAt.toLocaleDateString()}</span>
                  <div className="row" style={{ gap: 8 }}>
                    {p.settledAt ? (
                      <span className="badge badge-live">Settled</span>
                    ) : p.status === "finished" ? (
                      <span className="badge">Settling</span>
                    ) : (
                      <span className="muted small">—</span>
                    )}
                    <Link
                      className="btn btn-sm btn-ghost"
                      href={`/pay/${p.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open
                      <Icon name="arrowUpRight" size={13} />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}