// Build the hosted-checkout view from a Payment row. Used by the public
// /api/pay/[id]/view endpoint so the page shell never touches the database in
// the OpenNext server runtime (the API route uses the same edge DB client as the
// status endpoint).

import type { Payment } from "@prisma/client";
import QRCode from "qrcode";

import { findCurrency } from "./currencies";
import { paymentUri, paymentUriSupportsAmount } from "./payment-uri";
import { txUrlPrefix } from "./explorer";
import { networkSummaries } from "./checkout-networks";

const QR_OPTIONS = {
  margin: 1,
  width: 320,
  errorCorrectionLevel: "M" as const,
  color: { dark: "#0b0f1a", light: "#ffffff" },
};

export type CheckoutViewPayload = {
  payment_id: string;
  merchant: string;
  expires_at: string;
  server_now: string;
  success_url: string | null;
  cancel_url: string | null;
  partially_paid_url: string | null;
  description: string | null;
  order_id: string | null;
  networks: ReturnType<typeof networkSummaries>;
  initial: {
    status: string;
    amount: string;
    currency: string;
    currency_id: string;
    network: string;
    address: string;
    coin_name: string;
    logo: string;
    min_confirmations: number;
    qr: string;
    qr_uri: string | null;
    qr_amount_supported: boolean;
    payment_uri: string;
    explorer_tx_prefix: string | null;
    base_usd: string;
    gas_fee: string;
    swap_fee: string;
    gas_fee_usd: string | null;
    swap_fee_usd: string | null;
    total_usd: string | null;
    cross_chain: boolean;
    expected_usdt?: string;
    extra_id: string | null;
  };
};

export async function buildCheckoutView(
  payment: Payment,
  merchantName: string | null,
): Promise<CheckoutViewPayload> {
  const isCross = payment.provider === "changenow";
  const currency = isCross ? null : findCurrency(payment.currencyId);
  const payinAddress = payment.payinAddress ?? payment.address;
  const payinAmount = payment.payinAmount ?? payment.amount;
  const payinSymbol = payment.payinSymbol ?? payment.symbol;
  const payinNetwork = payment.payinNetwork ?? payment.network;

  const uri = isCross
    ? payinAddress
    : paymentUri(currency ?? undefined, payment.address, payment.amount);

  const networkLabel = isCross
    ? payinNetwork.toUpperCase()
    : currency
      ? currency.kind === "token"
        ? currency.networkCode
        : currency.network
      : payment.network;

  const qr = await QRCode.toDataURL(payinAddress, QR_OPTIONS);
  const qrUri =
    !isCross && uri !== payment.address
      ? await QRCode.toDataURL(uri, QR_OPTIONS)
      : null;

  const safeMerchant =
    merchantName && !/demo/i.test(merchantName) ? merchantName : "IgnisPayments";

  return {
    payment_id: payment.id,
    merchant: safeMerchant,
    expires_at: payment.expiresAt.toISOString(),
    server_now: new Date().toISOString(),
    success_url: payment.successUrl,
    cancel_url: payment.cancelUrl,
    partially_paid_url: payment.partiallyPaidUrl,
    description: payment.description,
    order_id: payment.orderId,
    networks: networkSummaries(),
    initial: {
      status: payment.status,
      amount: payinAmount,
      currency: payinSymbol,
      currency_id: payment.payinCurrencyId ?? payment.currencyId,
      network: networkLabel,
      address: payinAddress,
      coin_name: isCross ? payinSymbol : currency?.name ?? payment.symbol,
      logo: currency?.logo ?? "",
      min_confirmations: currency?.minConfirmations ?? 1,
      qr,
      qr_uri: qrUri,
      qr_amount_supported: isCross
        ? false
        : paymentUriSupportsAmount(currency ?? undefined),
      payment_uri: uri,
      explorer_tx_prefix: currency ? txUrlPrefix(currency) : null,
      base_usd: payment.baseAmount,
      gas_fee: isCross ? "0" : payment.networkFee,
      swap_fee: isCross ? "0" : payment.feeAmount,
      gas_fee_usd: null,
      swap_fee_usd: null,
      total_usd: null,
      cross_chain: isCross,
      expected_usdt: isCross ? payment.amount : undefined,
      extra_id: isCross ? payment.payinExtraId ?? null : null,
    },
  };
}
