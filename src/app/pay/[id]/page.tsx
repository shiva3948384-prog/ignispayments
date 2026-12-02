import { notFound } from "next/navigation";
import type { Metadata } from "next";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { findCurrency, paymentCurrencies } from "@/lib/currencies";
import { CROSS_CHAIN_ASSETS } from "@/lib/swap/catalogue";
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

const NETWORK_LABELS: Record<string, string> = {
  btc: "Bitcoin",
  eth: "Ethereum",
  bsc: "BNB Smart Chain",
  trx: "Tron",
  sol: "Solana",
  xrp: "XRP Ledger",
  ltc: "Litecoin",
  doge: "Dogecoin",
  bch: "Bitcoin Cash",
  ton: "TON",
  pol: "Polygon",
  matic: "Polygon",
  avax: "Avalanche",
  arbitrum: "Arbitrum",
  base: "Base",
  optimism: "Optimism",
};

const NATIVE_NETWORK_KEYS: Record<string, string> = {
  Bitcoin: "btc",
  Ethereum: "eth",
  "BNB Smart Chain": "bsc",
  Tron: "trx",
  Solana: "sol",
  Litecoin: "ltc",
  Dogecoin: "doge",
  "Bitcoin Cash": "bch",
  TON: "ton",
  Polygon: "pol",
  "Avalanche C-Chain": "avax",
  "Arbitrum One": "arbitrum",
  Base: "base",
  Optimism: "optimism",
};

type CheckoutCoin = {
  id: string;
  symbol: string;
  name: string;
  network: string;
  logo: string;
};

type CheckoutNetwork = {
  code: string;
  label: string;
  currencies: CheckoutCoin[];
};

function nativeNetworkKey(network: string): string {
  return (
    NATIVE_NETWORK_KEYS[network] ??
    network.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  );
}

function networkLabel(code: string): string {
  return NETWORK_LABELS[code] ?? code.toUpperCase();
}

/** Group native and catalogue assets by network, native first, no duplicates. */
function buildCheckoutNetworks(): CheckoutNetwork[] {
  const seen = new Set<string>();
  const groups = new Map<string, CheckoutNetwork>();

  const add = (key: string, coin: CheckoutCoin) => {
    const dedupe = `${coin.symbol.toUpperCase()}|${key}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    const label = networkLabel(key);
    const group =
      groups.get(key) ?? { code: key, label, currencies: [] as CheckoutCoin[] };
    group.currencies.push({ ...coin, network: label });
    groups.set(key, group);
  };

  for (const c of paymentCurrencies()) {
    add(nativeNetworkKey(c.network), {
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      network: c.network,
      logo: c.logo,
    });
  }

  for (const a of CROSS_CHAIN_ASSETS) {
    add(a.network, {
      id: a.id,
      symbol: a.ticker.toUpperCase(),
      name: a.name,
      network: a.network,
      logo: "",
    });
  }

  return [...groups.values()]
    .map((g) => ({
      ...g,
      currencies: g.currencies.sort((a, b) => a.symbol.localeCompare(b.symbol)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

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

  // Fetch the merchant name separately: the edge PostgREST shim is much more
  // reliable for a plain lookup than a relation `include` on the hot checkout
  // path.
  const merchant = await prisma.merchant
    .findUnique({ where: { id: payment.merchantId }, select: { name: true } })
    .catch(() => null);
  const merchantName =
    merchant?.name && !/demo/i.test(merchant.name)
      ? merchant.name
      : "IgnisPayments";

  const isCross = payment.provider === "changenow";
  const currency = isCross ? null : findCurrency(payment.currencyId);
  const payinAddress = payment.payinAddress ?? payment.address;
  const payinAmount = payment.payinAmount ?? payment.amount;
  const payinSymbol = payment.payinSymbol ?? payment.symbol;
  const payinNetwork = payment.payinNetwork ?? payment.network;
  const uri = isCross
    ? payinAddress
    : paymentUri(currency ?? undefined, payment.address, payment.amount);
  // Show a human network name: the coin's chain for native coins, the token
  // standard (ERC20/TRC20/...) for tokens — a "MAINNET" label helps nobody.
  const networkLabel = isCross
    ? payinNetwork.toUpperCase()
    : currency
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
  const qrAddress = await QRCode.toDataURL(payinAddress, qrOptions);
  // Only worth a second QR when the URI adds information (address + amount).
  const qrUri =
    !isCross && uri !== payment.address
      ? await QRCode.toDataURL(uri, qrOptions)
      : null;

  const networks = buildCheckoutNetworks();

  return (
    <div className="checkout-page">
      <CheckoutClient
        id={payment.id}
        merchant={merchantName}
        expiresAt={payment.expiresAt.toISOString()}
        serverNow={new Date().toISOString()}
        successUrl={payment.successUrl}
        cancelUrl={payment.cancelUrl}
        partiallyPaidUrl={payment.partiallyPaidUrl}
        description={payment.description}
        orderId={payment.orderId}
        networks={networks}
        initial={{
          status: payment.status,
          amount: payinAmount,
          currency: payinSymbol,
          currency_id: payment.payinCurrencyId ?? payment.currencyId,
          network: networkLabel,
          address: payinAddress,
          coin_name: isCross ? payinSymbol : currency?.name ?? payment.symbol,
          logo: currency?.logo ?? "",
          min_confirmations: currency?.minConfirmations ?? 1,
          qr: qrAddress,
          qr_uri: qrUri,
          qr_amount_supported: isCross ? false : paymentUriSupportsAmount(currency ?? undefined),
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
          extra_id: isCross ? payment.payinExtraId : null,
        }}
      />
    </div>
  );
}
