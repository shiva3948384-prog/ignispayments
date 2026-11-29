import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";

import { prisma } from "@/lib/db";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { findCurrency } from "@/lib/currencies";
import { resolveCurrency } from "@/lib/payments";
import { deriveAddress } from "@/lib/wallet";
import { quotePayment } from "@/lib/pricing";
import { getSwapFeeBps } from "@/lib/settlement";
import { isDemoMerchantEmail } from "@/lib/demo";
import { paymentUri, paymentUriSupportsAmount } from "@/lib/payment-uri";
import { txUrlPrefix } from "@/lib/explorer";
import { parseUnits } from "@/lib/units";

// POST /api/pay/{id}/select — the buyer chooses which coin to pay with.
//
// The invoice is priced in USD; switching only changes *how* it is paid. We
// re-quote the coin live (price + gas + swap), derive the deposit address for
// that coin on the same derivation index, and return everything the checkout
// needs to re-render (amount, address, QR, fees).
//
// Switching is only allowed while nothing has been received, so a buyer can
// never lose a payment by changing their mind mid-transfer.

const Body = z.object({ currency_id: z.string().min(1).max(40) });

const QR_OPTIONS = {
  margin: 1,
  width: 320,
  errorCorrectionLevel: "M" as const,
  color: { dark: "#0b0f1a", light: "#ffffff" },
};

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const rl = rateLimit(`select:${clientIp(req)}`, 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const { id } = await ctx.params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "currency_id is required." }, { status: 400 });
  }

  const payment = await prisma.payment.findUnique({ where: { id } });
  if (!payment) {
    return NextResponse.json({ error: "Payment not found" }, { status: 404 });
  }

  // Only an untouched, still-open invoice may switch.
  let received = 0n;
  try {
    received = parseUnits(payment.amountReceived || "0", payment.decimals);
  } catch {
    received = 0n;
  }
  if (payment.status !== "waiting" || received > 0n) {
    return NextResponse.json(
      { error: "This payment can no longer change its currency." },
      { status: 409 },
    );
  }
  if (payment.expiresAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "This payment has expired." }, { status: 409 });
  }

  let currency;
  try {
    currency = resolveCurrency(parsed.data.currency_id);
  } catch {
    return NextResponse.json({ error: "Unsupported currency." }, { status: 400 });
  }

  // Same coin: nothing to do, return the current view.
  if (payment.currencyId === currency.id) {
    const view = await buildView(payment, currency);
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  }

  let quote;
  try {
    // The demo checkout is gas-waived so its total stays at the $0.10 list price.
    const merchant = await prisma.merchant.findUnique({
      where: { id: payment.merchantId },
      select: { email: true },
    });
    const quoteOptions = isDemoMerchantEmail(merchant?.email) ? { gasUsd: 0 } : {};
    quote = await quotePayment(
      currency,
      payment.baseAmount,
      quoteOptions,
      () => getSwapFeeBps(),
    );
  } catch (err) {
    return NextResponse.json(
      { error: `Could not price ${currency.symbol}: ${(err as Error).message}` },
      { status: 503 },
    );
  }

  const derived = deriveAddress(currency, payment.derivationIndex);

  const updated = await prisma.payment.update({
    where: { id: payment.id },
    data: {
      currencyId: currency.id,
      symbol: currency.symbol,
      network: currency.networkCode,
      decimals: currency.decimals,
      amount: quote.total,
      networkFee: quote.gasFee,
      feeAmount: quote.swapFee,
      address: derived.address,
    },
  });

  const view = await buildView(updated, currency, quote);
  return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
}

type QuoteLike = {
  gasFee: string;
  swapFee: string;
  gasFeeUsd: string;
  swapFeeUsd: string;
  totalUsd: string;
  baseUsd: string;
};

async function buildView(
  payment: {
    id: string;
    status: string;
    amount: string;
    symbol: string;
    network: string;
    address: string;
    baseAmount: string;
    networkFee: string;
    feeAmount: string;
    expiresAt: Date;
  },
  currency: NonNullable<ReturnType<typeof findCurrency>>,
  quote?: QuoteLike,
) {
  const uri = paymentUri(currency, payment.address, payment.amount);
  const qr = await QRCode.toDataURL(payment.address, QR_OPTIONS);
  const qrUri = uri !== payment.address ? await QRCode.toDataURL(uri, QR_OPTIONS) : null;
  const networkLabel =
    currency.kind === "token" ? currency.networkCode : currency.network;

  return {
    payment_id: payment.id,
    status: payment.status,
    amount: payment.amount,
    currency: payment.symbol,
    currency_id: currency.id,
    network: networkLabel,
    address: payment.address,
    coin_name: currency.name,
    logo: currency.logo,
    min_confirmations: currency.minConfirmations,
    explorer_tx_prefix: txUrlPrefix(currency),
    qr,
    qr_uri: qrUri,
    qr_amount_supported: paymentUriSupportsAmount(currency),
    payment_uri: uri,
    expires_at: payment.expiresAt.toISOString(),
    // Fee breakdown (gas + swap are in the paid coin; usd values are for display).
    base_usd: quote?.baseUsd ?? payment.baseAmount,
    gas_fee: quote?.gasFee ?? payment.networkFee,
    swap_fee: quote?.swapFee ?? payment.feeAmount,
    gas_fee_usd: quote?.gasFeeUsd ?? null,
    swap_fee_usd: quote?.swapFeeUsd ?? null,
    total_usd: quote?.totalUsd ?? null,
  };
}