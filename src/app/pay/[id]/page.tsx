import { notFound } from "next/navigation";
import type { Metadata } from "next";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { findCurrency, paymentCurrencies } from "@/lib/currencies";
import { paymentUri, paymentUriSupportsAmount } from "@/lib/payment-uri";
import { txUrlPrefix } from "@/lib/explorer";
import { CheckoutClient } from "./checkout-client";

export const dynamic = "force-dynamic";

// Checkout pages are private (unguessable ids) and must never be indexed.
export const metadata: Metadata = {
  title: "IgnisPayments · Secure checkout",
  description: "Pay with cryptocurrency. Funds go directly to the merchant wallet.",
  robots: { index: false, follow: false },
};

export default async function PayPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // If the database is saturated, do NOT throw a 500 (which looks like a crash
  // to the buyer). Show a calm "try again" screen; the payment itself is safe.
  let payment;
  try {
    payment = await prisma.payment.findUnique({
      where: { id },
      include: { merchant: { select: { name: true } } },
    });
  } catch (err) {
    console.error("checkout: database unavailable", err);
    return (
      <div className="checkout-page">
        <div
          className="container"
          style={{
            maxWidth: 520,
            margin: "0 auto",
            padding: "72px 24px",
            textAlign: "center",
          }}
        >
          <h1 style={{ marginBottom: 8 }}>Checkout is busy</h1>
          <p style={{ opacity: 0.75, marginBottom: 24 }}>
            We are handling a lot of traffic right now. Your payment is safe —
            this page will refresh in a few seconds.
          </p>
          <a className="btn btn-primary" href={`/pay/${id}`}>
            Try again
          </a>
        </div>
      </div>
    );
  }

  if (!payment) notFound();

  const currency = findCurrency(payment.currencyId);
  const uri = paymentUri(currency, payment.address, payment.amount);
  // Show a human network name: the coin's chain for native coins, the token
  // standard (ERC20/TRC20/...) for tokens — a "MAINNET" label helps nobody.
  const networkLabel = currency
    ? currency.kind === "token"
      ? currency.networkCode
      : currency.network
    : payment.network;

  const qrOptions = {
    margin: 1,
    width: 320,
    errorCorrectionLevel: "M" as const,
    color: { dark: "#0b0f1a", light: "#ffffff" },
  };
  const qrAddress = await QRCode.toDataURL(payment.address, qrOptions);
  // Only worth a second QR when the URI adds information (address + amount).
  const qrUri =
    uri !== payment.address ? await QRCode.toDataURL(uri, qrOptions) : null;

  const currencies = paymentCurrencies().map((c) => ({
    id: c.id,
    symbol: c.symbol,
    name: c.name,
    network: c.kind === "token" ? c.networkCode : c.network,
    logo: c.logo,
  }));

  return (
    <div className="checkout-page">
      <CheckoutClient
        id={payment.id}
        merchant={payment.merchant?.name ?? "IgnisPayments"}
        expiresAt={payment.expiresAt.toISOString()}
        serverNow={new Date().toISOString()}
        successUrl={payment.successUrl}
        cancelUrl={payment.cancelUrl}
        partiallyPaidUrl={payment.partiallyPaidUrl}
        description={payment.description}
        orderId={payment.orderId}
        currencies={currencies}
        initial={{
          status: payment.status,
          amount: payment.amount,
          currency: payment.symbol,
          currency_id: payment.currencyId,
          network: networkLabel,
          address: payment.address,
          coin_name: currency?.name ?? payment.symbol,
          logo: currency?.logo ?? "",
          min_confirmations: currency?.minConfirmations ?? 1,
          qr: qrAddress,
          qr_uri: qrUri,
          qr_amount_supported: paymentUriSupportsAmount(currency),
          payment_uri: uri,
          explorer_tx_prefix: currency ? txUrlPrefix(currency) : null,
          base_usd: payment.baseAmount,
          gas_fee: payment.networkFee,
          swap_fee: payment.feeAmount,
          gas_fee_usd: null,
          swap_fee_usd: null,
          total_usd: null,
        }}
      />
    </div>
  );
}
