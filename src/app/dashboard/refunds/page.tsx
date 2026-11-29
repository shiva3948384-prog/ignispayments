import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { refundableUnits } from "@/lib/refunds";
import { formatUnits } from "@/lib/units";
import { RefundForm, type RefundablePayment } from "./refund-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "IgnisPayments · Refunds" };

function trimZeros(v: string): string {
  return v.includes(".") ? v.replace(/\.?0+$/, "") : v;
}

function badgeClass(status: string): string {
  if (status === "paid") return "badge badge-live";
  if (status === "rejected" || status === "failed") return "badge badge-dead";
  return "badge";
}

export default async function RefundsPage() {
  const merchant = await getCurrentMerchant();
  if (!merchant) return null;

  const [payments, refunds] = await Promise.all([
    prisma.payment.findMany({
      where: {
        merchantId: merchant.id,
        status: "finished",
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        orderId: true,
        symbol: true,
        netAmount: true,
        refundedAmount: true,
        refundAddress: true,
      },
    }),
    prisma.refund.findMany({
      where: { merchantId: merchant.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  const refundable: RefundablePayment[] = payments
    .map((p) => ({
      id: p.id,
      orderId: p.orderId,
      symbol: p.symbol,
      remaining: formatUnits(refundableUnits(p), 18),
      refundAddress: p.refundAddress,
    }))
    .filter((p) => Number(p.remaining) > 0);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div>
        <h1 className="page-title">Refunds</h1>
        <p className="muted small" style={{ margin: "6px 0 0" }}>
          Send money back to a buyer. Refunds are paid in USDT-BEP20 and reserved
          from your available balance while they are processed.
        </p>
      </div>

      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 12 }}>
          Request a refund
        </h2>
        <RefundForm payments={refundable} />
      </div>

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <div style={{ padding: "16px 18px 0" }}>
          <h2 className="card-title">Refund history</h2>
        </div>
        <table className="table" aria-label="Refund history">
          <thead>
            <tr>
              <th scope="col">Payment</th>
              <th scope="col">Amount</th>
              <th scope="col">To</th>
              <th scope="col">Status</th>
              <th scope="col">Tx</th>
              <th scope="col">Requested</th>
            </tr>
          </thead>
          <tbody>
            {refunds.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">
                  No refunds yet.
                </td>
              </tr>
            ) : (
              refunds.map((r) => (
                <tr key={r.id}>
                  <td className="mono small">{r.paymentId.slice(0, 14)}…</td>
                  <td style={{ whiteSpace: "nowrap", fontWeight: 600 }}>
                    {trimZeros(r.amount)} USDT
                  </td>
                  <td
                    className="mono small"
                    style={{ wordBreak: "break-all", maxWidth: 180 }}
                  >
                    {r.address}
                  </td>
                  <td>
                    <span className={badgeClass(r.status)}>{r.status}</span>
                  </td>
                  <td className="mono small" style={{ wordBreak: "break-all", maxWidth: 140 }}>
                    {r.txid ?? "—"}
                  </td>
                  <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                    {r.createdAt.toLocaleDateString()}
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