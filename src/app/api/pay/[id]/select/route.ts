import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";

import { prisma } from "@/lib/db";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { findCurrency } from "@/lib/currencies";
import { resolveCurrency, crossChainPaymentAddress } from "@/lib/payments";
import { deriveAddress } from "@/lib/wallet";
import { quotePayment } from "@/lib/pricing";
import { getSwapFeeBps } from "@/lib/settlement";
import { isDemoMerchantEmail } from "@/lib/demo";
import { paymentUri, paymentUriSupportsAmount } from "@/lib/payment-uri";
import { txUrlPrefix } from "@/lib/explorer";
import { parseUnits } from "@/lib/units";
import { createPayinOrder, quotePayin, resolvePayinAsset } from "@/lib/payin/service";
import { getSettlementDestination } from "@/lib/payout";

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

  let currency: ReturnType<typeof resolveCurrency> | null = null;
  try {
    currency = resolveCurrency(parsed.data.currency_id);
  } catch {
    currency = null;
  }

  if (!currency) {
    let asset;
    try {
      asset = resolvePayinAsset(parsed.data.currency_id);
    } catch (err) {
      return NextResponse.json(
        { error: (err as Error).message || "Unsupported currency." },
        { status: 400 },
      );
    }
    if (!asset) {
      return NextResponse.json({ error: "Unsupported currency." }, { status: 400 });
    }

    // A provider order is a real address. Never create a second one for the
    // same invoice: the buyer could fund the old address after the switch.
    if (payment.providerRef) {
      if (payment.payinCurrencyId === asset.id && payment.payinAddress) {
        return NextResponse.json(await buildCrossChainView(payment), {
          headers: { "Cache-Control": "no-store" },
        });
      }
      return NextResponse.json(
        {
          error:
            "This payment already has a cross-chain order. Cancel it and create a new invoice to change assets.",
        },
        { status: 409 },
      );
    }

    let quote;
    try {
      quote = await quotePayin({ asset, baseUsd: payment.baseAmount });
    } catch (err) {
      const status = (err as { status?: number }).status ?? 503;
      return NextResponse.json(
        { error: (err as Error).message || "Could not quote this asset." },
        { status },
      );
    }

    let settlementAddress: string | null;
    try {
      settlementAddress = await getSettlementDestination();
    } catch {
      settlementAddress = null;
    }
    if (!settlementAddress) {
      return NextResponse.json(
        { error: "Cross-chain settlement is not configured." },
        { status: 503 },
      );
    }

    let order;
    try {
      order = await createPayinOrder({ asset, quote, settlementAddress });
    } catch (err) {
      const status = (err as { status?: number }).status ?? 503;
      return NextResponse.json(
        { error: (err as Error).message || "Could not create the pay-in order." },
        { status },
      );
    }

    const providerExpiry = quote.validUntil ? Date.parse(quote.validUntil) : NaN;
    const expiresAt = new Date(
      Math.max(
        Date.now() + 60_000,
        Number.isFinite(providerExpiry)
          ? Math.min(payment.expiresAt.getTime(), providerExpiry)
          : payment.expiresAt.getTime(),
      ),
    );

    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        currencyId: "USDT.BEP20",
        symbol: "USDT",
        network: "BEP20",
        decimals: 18,
        amount: quote.toAmount,
        feeAmount: "0",
        networkFee: "0",
        address: crossChainPaymentAddress(),
        provider: "changenow",
        providerRef: order.id,
        providerStatus: order.status,
        payinCurrencyId: asset.id,
        payinSymbol: asset.ticker.toUpperCase(),
        payinNetwork: asset.network,
        payinAddress: order.payinAddress,
        payinAmount: order.fromAmount,
        payinExtraId: order.payinExtraId ?? null,
        providerToAmount: order.toAmount ?? quote.toAmount,
        quoteExpiresAt: quote.validUntil ? new Date(quote.validUntil) : null,
        expiresAt,
      },
    });

    return NextResponse.json(await buildCrossChainView(updated), {
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Same coin: nothing to do, return the current view.
  if (payment.currencyId === currency.id) {
    const view = await buildView(payment, currency);
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  }

  // Switching away from a live provider order would orphan its address.
  if (payment.providerRef) {
    return NextResponse.json(
      {
        error:
          "This payment already has a cross-chain order. Cancel it and create a new invoice to change assets.",
      },
      { status: 409 },
    );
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
      provider: null,
      providerRef: null,
      providerStatus: null,
      payinCurrencyId: null,
      payinSymbol: null,
      payinNetwork: null,
      payinAddress: null,
      payinAmount: null,
      providerToAmount: null,
      quoteExpiresAt: null,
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

/** View for a payment whose buyer pays a catalogue asset via the provider. */
async function buildCrossChainView(payment: {
  id: string;
  status: string;
  baseAmount: string;
  amount: string;
  payinSymbol: string | null;
  payinCurrencyId: string | null;
  payinNetwork: string | null;
  payinAddress: string | null;
  payinAmount: string | null;
  payinExtraId: string | null;
  expiresAt: Date;
}) {
  const address = payment.payinAddress ?? "";
  const amount = payment.payinAmount ?? "";
  const qr = await QRCode.toDataURL(address, QR_OPTIONS);
  return {
    payment_id: payment.id,
    status: payment.status,
    amount,
    currency: payment.payinSymbol ?? "",
    currency_id: payment.payinCurrencyId ?? "",
    network: (payment.payinNetwork ?? "").toUpperCase(),
    address,
    coin_name: payment.payinSymbol ?? "",
    logo: "",
    min_confirmations: 1,
    explorer_tx_prefix: null,
    qr,
    qr_uri: null,
    qr_amount_supported: false,
    payment_uri: address,
    expires_at: payment.expiresAt.toISOString(),
    base_usd: payment.baseAmount,
    gas_fee: "0",
    swap_fee: "0",
    gas_fee_usd: null,
    swap_fee_usd: null,
    total_usd: null,
    cross_chain: true,
    expected_usdt: payment.amount,
    extra_id: payment.payinExtraId ?? null,
  };
}