import type { Payment, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { isUniqueViolation } from "./db-error";
import { ApiError } from "./api-auth";
import { CURRENCIES, type Currency } from "./currencies";
import { deriveAddress } from "./wallet";
import { getSwapFeeBps, type FeeMode } from "./settlement";
import { quotePayment, type Quote } from "./pricing";
import { parseUnits, formatUnits } from "./units";
import {
  createPayinOrder,
  isPayinConfigured,
  quotePayin,
  resolvePayinAsset,
  usdTo18,
  type PayinAsset,
} from "./payin/service";
import { getSettlementDestination } from "./payout";

/** Merchant-facing ledger is always USD/USDT, stored with 18 decimals. */
const USD_DECIMALS = 18;

/**
 * Cross-chain payments store the provider's real deposit address in
 * `payinAddress`. `Payment.address` is still `@unique`, and providers may reuse
 * the same pay-in address across orders, so keep a unique internal token there.
 */
export function crossChainPaymentAddress(): string {
  try {
    return `xchain:${globalThis.crypto.randomUUID()}`;
  } catch {
    return `xchain:${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

/**
 * Smallest invoice the gateway accepts, in USD. Below this the buyer's gas +
 * swap fees dominate the payment, so we reject it up front with a clear error.
 */
export const MIN_INVOICE_USD = "0.1";

const COUNTER_KEY = "payment_index";

/** Resolve a currency by symbol (with optional network) or full id. */
export function resolveCurrency(currency: string, network?: string): Currency {
  const q = currency.trim().toUpperCase();
  let list = CURRENCIES.filter((c) => c.id.toUpperCase() === q);
  if (list.length === 0) {
    list = CURRENCIES.filter((c) => c.symbol.toUpperCase() === q);
  }
  if (list.length === 0) {
    throw new ApiError(400, "UNKNOWN_CURRENCY", `Unsupported currency: ${currency}`);
  }
  if (network) {
    const n = network.trim().toUpperCase();
    const match = list.find(
      (c) => c.networkCode.toUpperCase() === n || c.network.toUpperCase() === n,
    );
    if (!match) {
      throw new ApiError(
        400,
        "UNKNOWN_NETWORK",
        `${currency} is not available on network ${network}.`,
      );
    }
    return match;
  }
  return list[0];
}

/** Validate and normalise an amount to an exact fixed-decimal string. */
export function normalizeAmount(value: string | number, decimals: number): string {
  const s = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) {
    throw new ApiError(400, "INVALID_AMOUNT", "Amount must be a positive number.");
  }
  const [intRaw, fracRaw = ""] = s.split(".");
  if (fracRaw.length > decimals) {
    throw new ApiError(
      400,
      "INVALID_AMOUNT",
      `Amount has too many decimal places (max ${decimals} for this currency).`,
    );
  }
  const int = intRaw.replace(/^0+(?=\d)/, "");
  const frac = fracRaw.padEnd(decimals, "0");
  const isZero = BigInt(int) === 0n && !/[1-9]/.test(frac);
  if (isZero) {
    throw new ApiError(400, "INVALID_AMOUNT", "Amount must be greater than zero.");
  }
  return decimals > 0 ? `${int}.${frac}` : int;
}

/**
 * The merchant's USD tolerance converted into the buyer's coin at the quote
 * price, clamped to the base amount (never larger than the invoice itself).
 */
function toleranceCoinUnits(
  toleranceUsd: string,
  quote: Quote,
  currency: Currency,
): string {
  let tolUsd = 0n;
  try {
    tolUsd = parseUnits(toleranceUsd || "0", USD_DECIMALS);
  } catch {
    tolUsd = 0n;
  }
  if (tolUsd <= 0n) return "0";
  const baseUsdUnits = parseUnits(quote.baseUsd, USD_DECIMALS);
  const baseCoinUnits = parseUnits(quote.baseCoin, currency.decimals);
  if (baseUsdUnits <= 0n || baseCoinUnits <= 0n) return "0";
  const tolCoin = (baseCoinUnits * tolUsd) / baseUsdUnits;
  const capped = tolCoin > baseCoinUnits ? baseCoinUnits : tolCoin;
  return formatUnits(capped, currency.decimals);
}

/** Atomically allocate the next global derivation index. */
async function nextIndex(): Promise<number> {
  const row = await prisma.counter.upsert({
    where: { key: COUNTER_KEY },
    create: { key: COUNTER_KEY, value: 1 },
    update: { value: { increment: 1 } },
  });
  return row.value;
}

export type CreatePaymentInput = {
  merchantId: string;
  /** The merchant's list price, in USD (settled as USDT). */
  amount: string | number;
  /** Coin the buyer pays with. Defaults to USDT-BEP20. */
  currency?: string;
  network?: string;
  orderId?: string;
  callbackUrl?: string;
  successUrl?: string;
  /** Free-text order description shown on the hosted checkout. */
  description?: string;
  /** Where to send a buyer who cancels an unpaid invoice. */
  cancelUrl?: string;
  /** Where to send a buyer who has underpaid but the invoice is still open. */
  partiallyPaidUrl?: string;
  /** Optional USDT-BEP20 address to send refunds to. */
  refundAddress?: string;
  expiresIn?: number;
  /** Kept for API compatibility. Fees are always charged to the payer. */
  feeMode?: FeeMode;
  /**
   * Internal override for the gas fee (USD). Only the demo checkout
   * uses this (0, so its total equals the list price). Never set from the
   * public API.
   */
  gasUsd?: number;
};

export async function createPayment(input: CreatePaymentInput) {
  // Idempotent order codes: a repeated create with the same order_id returns the
  // payment that already exists — and does so before any pricing/network work,
  // so retries stay cheap and still succeed during a price-feed outage.
  if (input.orderId) {
    const existing = await prisma.payment.findFirst({
      where: { merchantId: input.merchantId, orderId: input.orderId },
    });
    if (existing) {
      const existingCurrency =
        CURRENCIES.find((c) => c.id === existing.currencyId) ??
        resolveCurrency(input.currency ?? "USDT.BEP20", input.network);
      return { payment: existing, currency: existingCurrency, quote: null };
    }
  }

  // Resolve the buyer's requested asset. Native assets keep the direct
  // on-chain path; a catalogue asset creates a provider pay-in order instead.
  const requested = input.currency ?? "USDT.BEP20";
  const cross = resolvePayinAsset(requested, input.network);
  if (cross) return createCrossChainPayment(input, cross);

  const currency = resolveCurrency(input.currency ?? "USDT.BEP20", input.network);

  // The merchant prices in USD; this is also the merchant's USDT credit.
  const baseUsd = normalizeAmount(input.amount, USD_DECIMALS);
  if (parseUnits(baseUsd, USD_DECIMALS) < parseUnits(MIN_INVOICE_USD, USD_DECIMALS)) {
    throw new ApiError(
      400,
      "AMOUNT_TOO_LOW",
      `The minimum invoice amount is $${MIN_INVOICE_USD}.`,
    );
  }

  // Convert the USD price into the buyer's coin and add the flat gas + swap fees.
  const quoteOptions = input.gasUsd !== undefined ? { gasUsd: input.gasUsd } : {};
  const quote = await quotePayment(
    currency,
    baseUsd,
    quoteOptions,
    () => getSwapFeeBps(),
  );
  if (parseUnits(quote.total, currency.decimals) <= 0n) {
    throw new ApiError(400, "INVALID_AMOUNT", "Amount must be greater than zero.");
  }

  // Snapshot the merchant's underpayment tolerance in the buyer's coin so the
  // watcher can accept a small shortfall without a price lookup.
  const merchantRow = await prisma.merchant.findUnique({
    where: { id: input.merchantId },
    select: { toleranceUsd: true },
  });
  const toleranceAmount = toleranceCoinUnits(
    merchantRow?.toleranceUsd ?? "0",
    quote,
    currency,
  );

  // Derive a fresh deposit address. If two concurrent requests with the same
  // order_id both get here, the unique constraint below still keeps them from
  // creating a duplicate payment.
  const index = await nextIndex();
  const derived = deriveAddress(currency, index);

  const expiresIn =
    input.expiresIn && input.expiresIn > 0 ? Math.min(input.expiresIn, 86400) : 1800;

  const payment = await prisma.payment
    .create({
      data: {
        merchantId: input.merchantId,
        orderId: input.orderId ?? null,
        currencyId: currency.id,
        symbol: currency.symbol,
        network: currency.networkCode,
        decimals: currency.decimals,
        // What the buyer sends, in the coin they chose (price + gas + swap).
        amount: quote.total,
        // Merchant-ledger fields are always USD/USDT (18 dp).
        baseAmount: quote.baseUsd,
        feeAmount: quote.swapFee,
        networkFee: quote.gasFee,
        toleranceAmount,
        netAmount: quote.baseUsd,
        feeMode: "payer",
        address: derived.address,
        derivationIndex: index,
        callbackUrl: input.callbackUrl ?? null,
        successUrl: input.successUrl ?? null,
        description: input.description ?? null,
        cancelUrl: input.cancelUrl ?? null,
        partiallyPaidUrl: input.partiallyPaidUrl ?? null,
        refundAddress: input.refundAddress ?? null,
        expiresAt: new Date(Date.now() + expiresIn * 1000),
      },
    })
    .catch(async (err: unknown) => {
      // The check above is not atomic: two concurrent requests with the same
      // order_id can both pass it, then one trips the unique constraint. Return
      // the row the other request created so the call stays idempotent.
      // (`isUniqueViolation` covers both Prisma `P2002` and PostgREST `23505`.)
      if (isUniqueViolation(err) && input.orderId) {
        const existing = await prisma.payment.findFirst({
          where: { merchantId: input.merchantId, orderId: input.orderId },
        });
        if (existing) return existing;
      }
      throw err;
    });

  return { payment, currency, quote };
}

/**
 * Create an invoice paid in a catalogue asset. The provider order is created
 * before the row is persisted; if anything fails, no invoice is left behind.
 *
 * Accounting stays in USDT: `amount` is the expected USDT output, `baseAmount`
 * is the merchant's USD price, and `payin*` holds the buyer's asset and amount.
 */
async function createCrossChainPayment(
  input: CreatePaymentInput,
  asset: PayinAsset,
) {
  const baseUsd = normalizeAmount(input.amount, USD_DECIMALS);
  if (parseUnits(baseUsd, USD_DECIMALS) < parseUnits(MIN_INVOICE_USD, USD_DECIMALS)) {
    throw new ApiError(
      400,
      "AMOUNT_TOO_LOW",
      `The minimum invoice amount is $${MIN_INVOICE_USD}.`,
    );
  }

  if (!isPayinConfigured()) {
    throw new ApiError(
      503,
      "CROSS_CHAIN_UNAVAILABLE",
      "Cross-chain payments are not configured on this deployment.",
    );
  }

  const quote = await quotePayin({ asset, baseUsd });
  const settlementAddress = await getSettlementDestination();
  if (!settlementAddress) {
    throw new ApiError(
      503,
      "SETTLEMENT_UNAVAILABLE",
      "No settlement address is configured for cross-chain payments.",
    );
  }
  const order = await createPayinOrder({
    asset,
    quote,
    settlementAddress,
  });

  const merchantRow = await prisma.merchant.findUnique({
    where: { id: input.merchantId },
    select: { toleranceUsd: true },
  });
  const toleranceAmount = usdTo18(merchantRow?.toleranceUsd ?? "0");

  const expiresIn =
    input.expiresIn && input.expiresIn > 0 ? Math.min(input.expiresIn, 86400) : 1800;
  const requestedExpiry = Date.now() + expiresIn * 1000;
  const providerExpiry = quote.validUntil ? Date.parse(quote.validUntil) : NaN;
  const expiresAt = new Date(
    Math.max(
      Date.now() + 60_000,
      Number.isFinite(providerExpiry)
        ? Math.min(requestedExpiry, providerExpiry)
        : requestedExpiry,
    ),
  );

  const index = await nextIndex();
  const payment = await prisma.payment
    .create({
      data: {
        merchantId: input.merchantId,
        orderId: input.orderId ?? null,
        currencyId: "USDT.BEP20",
        symbol: "USDT",
        network: "BEP20",
        decimals: 18,
        amount: quote.toAmount,
        amountReceived: "0",
        baseAmount: baseUsd,
        feeAmount: "0",
        networkFee: "0",
        toleranceAmount,
        netAmount: baseUsd,
        feeMode: "payer",
        address: crossChainPaymentAddress(),
        derivationIndex: index,
        status: "waiting",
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
        callbackUrl: input.callbackUrl ?? null,
        successUrl: input.successUrl ?? null,
        description: input.description ?? null,
        cancelUrl: input.cancelUrl ?? null,
        partiallyPaidUrl: input.partiallyPaidUrl ?? null,
        refundAddress: input.refundAddress ?? null,
        expiresAt,
      },
    })
    .catch(async (err: unknown) => {
      if (isUniqueViolation(err) && input.orderId) {
        const existing = await prisma.payment.findFirst({
          where: { merchantId: input.merchantId, orderId: input.orderId },
        });
        if (existing) return existing;
      }
      throw err;
    });

  return { payment, currency: null, quote: null };
}

export type PaymentWithSweeps = Prisma.PaymentGetPayload<{
  include: { sweeps: true };
}>;

/** Most recent payments for a merchant (dashboard list). */
export async function listMerchantPayments(
  merchantId: string,
  take = 50,
): Promise<PaymentWithSweeps[]> {
  return prisma.payment.findMany({
    where: { merchantId },
    orderBy: { createdAt: "desc" },
    take,
    include: { sweeps: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
}

/**
 * Free-text dashboard search.
 *
 * Deliberately four simple `contains` queries merged in memory instead of one
 * `OR`: the edge data layer (PostgREST) has no `OR` translation, so this keeps
 * the exact same code path working on both Prisma and the edge shim.
 */
export async function searchMerchantPayments(
  merchantId: string,
  query: string,
  take = 50,
): Promise<PaymentWithSweeps[]> {
  const q = query.trim();
  if (!q) return [];

  const find = (where: Prisma.PaymentWhereInput) =>
    prisma.payment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      include: { sweeps: { orderBy: { createdAt: "desc" }, take: 1 } },
    });

  const [byId, byOrder, byAddress, byTxid] = await Promise.all([
    find({ merchantId, id: { contains: q } }),
    find({ merchantId, orderId: { contains: q } }),
    find({ merchantId, address: { contains: q } }),
    find({ merchantId, txid: { contains: q } }),
  ]);

  const merged = new Map<string, PaymentWithSweeps>();
  for (const p of [...byId, ...byOrder, ...byAddress, ...byTxid]) merged.set(p.id, p);

  return [...merged.values()]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, take);
}

export type SerializedPayment = {
  payment_id: string;
  status: string;
  address: string;
  amount: string;
  amount_received: string;
  currency: string;
  currency_id: string;
  network: string;
  confirmations: number;
  txid: string | null;
  order_id: string | null;
  checkout_url: string;
  success_url: string | null;
  cancel_url: string | null;
  partially_paid_url: string | null;
  description: string | null;
  /** USDT-BEP20 address refunds will be sent to, if one was supplied. */
  refund_address: string | null;
  expires_at: string;
  created_at: string;
  /** Settlement breakdown (merchant-facing API). */
  base_amount: string;
  swap_fee: string;
  network_fee: string;
  net_amount: string;
  fee_mode: string;
  refunded_amount: string;
  /** Present only for cross-chain pay-in orders. */
  provider: string | null;
  provider_status: string | null;
  payin_currency: string | null;
  payin_currency_id: string | null;
  payin_network: string | null;
  payin_address: string | null;
  payin_amount: string | null;
  payin_extra_id: string | null;
  expected_usdt: string | null;
};

export function serializePayment(p: Payment, baseUrl: string): SerializedPayment {
  return {
    payment_id: p.id,
    status: p.status,
    address: p.payinAddress ?? p.address,
    amount: p.amount,
    amount_received: p.amountReceived,
    currency: p.symbol,
    currency_id: p.currencyId,
    network: p.network,
    confirmations: p.confirmations,
    txid: p.txid,
    order_id: p.orderId,
    checkout_url: `${baseUrl}/pay/${p.id}`,
    success_url: p.successUrl,
    cancel_url: p.cancelUrl,
    partially_paid_url: p.partiallyPaidUrl,
    description: p.description,
    refund_address: p.refundAddress,
    expires_at: p.expiresAt.toISOString(),
    created_at: p.createdAt.toISOString(),
    base_amount: p.baseAmount,
    swap_fee: p.feeAmount,
    network_fee: p.networkFee,
    net_amount: p.netAmount,
    fee_mode: p.feeMode,
    refunded_amount: p.refundedAmount,
    provider: p.provider ?? null,
    provider_status: p.providerStatus ?? null,
    payin_currency: p.payinSymbol ?? null,
    payin_currency_id: p.payinCurrencyId ?? null,
    payin_network: p.payinNetwork ?? null,
    payin_address: p.payinAddress ?? null,
    payin_amount: p.payinAmount ?? null,
    payin_extra_id: p.payinExtraId ?? null,
    expected_usdt: p.provider ? p.amount : null,
  };
}

export function baseUrlFrom(req: Request): string {
  const envUrl = process.env.APP_URL?.replace(/\/$/, "");
  if (envUrl) return envUrl;
  const proto = req.headers.get("x-forwarded-proto") ?? "http";
  const host = req.headers.get("host") ?? "localhost:3000";
  return `${proto}://${host}`;
}