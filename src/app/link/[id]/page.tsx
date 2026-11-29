import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { prisma } from "@/lib/db";
import { Icon } from "@/components/icons";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "IgnisPayments · Payment",
  robots: { index: false, follow: false },
};

function trimZeros(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

export default async function PaymentLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;

  let link;
  try {
    link = await prisma.paymentLink.findUnique({
      where: { id },
      include: { merchant: { select: { name: true } } },
    });
  } catch (err) {
    console.error("payment link: database unavailable", err);
    return (
      <div className="checkout-page">
        <div className="container" style={{ maxWidth: 520, margin: "0 auto", padding: "72px 24px" }}>
          <h1>Checkout is busy</h1>
          <p className="muted">Please refresh in a few seconds.</p>
        </div>
      </div>
    );
  }

  if (!link || !link.active) notFound();

  const merchant = link.merchant?.name?.trim() || "IgnisPayments";

  return (
    <div className="checkout-page">
      <div className="container" style={{ maxWidth: 520, margin: "0 auto", padding: "56px 24px" }}>
        <div className="checkout-card">
          <div className="checkout-top">
            <div className="checkout-coin">
              <Icon name="receipt" size={28} />
              <div>
                <div style={{ fontWeight: 700 }}>{link.title || "Payment request"}</div>
                <div className="muted small">{merchant}</div>
              </div>
            </div>
            <span className="status-pill status-waiting">
              <span className="sd" />
              Awaiting payment
            </span>
          </div>

          {link.description && (
            <p className="muted" style={{ marginTop: 10 }}>
              {link.description}
            </p>
          )}

          <div className="pay-amount">
            <div className="big">${trimZeros(link.amount)}</div>
            <div className="unit">
              {link.currency
                ? `pay in ${link.currency}`
                : "choose your coin on the next screen"}
            </div>
          </div>

          {error === "1" && (
            <div className="alert alert-error" style={{ marginBottom: 12 }}>
              Could not start this payment. Please try again.
            </div>
          )}

          <form action={`/link/${link.id}/start`} method="post">
            <button className="btn btn-primary" type="submit" style={{ width: "100%" }}>
              Continue to payment
              <Icon name="arrowUpRight" size={14} />
            </button>
          </form>

          <div
            className="checkout-foot"
            style={{ marginTop: 16, borderTop: "1px solid var(--border-soft)", paddingTop: 14 }}
          >
            Powered &amp; secured by <b style={{ color: "var(--muted)" }}>IgnisPayments</b>
          </div>
        </div>
      </div>
    </div>
  );
}