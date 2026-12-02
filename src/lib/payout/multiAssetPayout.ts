// =============================================================================
// Multi-asset payout client — Payout provider API v2 (NOT WIRED YET).
// =============================================================================
//
// Purpose: let a merchant withdraw their USDT balance in the currency they
// choose (BTC, ETH, SOL, TRX, ...), not only USDT-BEP20.
//
// Flow:
//   1. quote()      -> minimum + estimated output for `fromAmount` USDT.
//   2. createOrder()-> Payout provider returns a BEP20 pay-in address.
//   3. caller sends exactly `fromAmount` USDT to that address (hot wallet).
//   4. status()     -> poll until `finished`; the merchant's asset is sent to
//                      the address supplied at create time.
//
// Safety rules:
//   * No API key -> every network method throws PAYOUT_NOT_CONFIGURED.
//   * Below the provider minimum -> PAYOUT_BELOW_MINIMUM, no order created.
//   * Invalid/empty address or amount -> PAYOUT_INVALID, no HTTP call.
//   * Provider 4xx -> permanent error; 429/5xx -> transient error.
//   * The API key is only ever sent as a header and never echoed in errors.
//
// This module does not move funds by itself. It only creates/reads provider
// orders; the hot-wallet transfer is a separate, explicit step in the wiring.
// =============================================================================

import type { JsonHttpInit } from "../fee/providers";
import { isBep20Address } from "../settlement";

/* ================================ types ================================= */

export type PayoutHttpResponse = {
  status: number;
  body: unknown;
};

/** Injected HTTP primitive that preserves the status code + body. */
export type PayoutHttp = (
  url: string,
  init?: JsonHttpInit,
) => Promise<PayoutHttpResponse>;

export interface MultiAssetPayoutConfig {
  apiKey?: string;
  /** Payout provider partner link id (applies the partner commission). */
  linkId?: string;
  baseUrl?: string;
  /** Funding leg. Fixed to the gateway's settlement asset. */
  fundingCurrency?: string;
  fundingNetwork?: string;
  now?: () => Date;
}

export type PayoutAssetRef = {
  /** Payout provider ticker, lowercase (e.g. "btc", "usdt"). */
  currency: string;
  /** Payout provider network, lowercase (e.g. "btc", "bsc", "trx"). */
  network: string;
};

export interface PayoutQuote {
  provider: "changenow";
  fromCurrency: string;
  fromNetwork: string;
  toCurrency: string;
  toNetwork: string;
  fromAmount: string;
  toAmount: string;
  minFromAmount: string;
  depositFee?: string;
  withdrawalFee?: string;
  validUntil?: string;
  speedForecast?: string;
  warning?: string;
  raw: Record<string, unknown>;
}

export interface PayoutOrder {
  provider: "changenow";
  id: string;
  payinAddress: string;
  payoutAddress: string;
  fromCurrency: string;
  fromNetwork: string;
  toCurrency: string;
  toNetwork: string;
  fromAmount: string;
  toAmount?: string;
  status: string;
  validUntil?: string;
  refundAddress?: string;
  raw: Record<string, unknown>;
}

export type PayoutOrderStatus =
  | "waiting"
  | "confirming"
  | "exchanging"
  | "sending"
  | "finished"
  | "failed"
  | "refunded"
  | "expired"
  | "verifying"
  | "unknown";

export interface PayoutStatusResult {
  id: string;
  status: PayoutOrderStatus;
  toAmount?: string;
  txHash?: string;
  raw: Record<string, unknown>;
}

export type PayoutErrorCode =
  | "PAYOUT_NOT_CONFIGURED"
  | "PAYOUT_INVALID"
  | "PAYOUT_BELOW_MINIMUM"
  | "PAYOUT_PROVIDER"
  | "PAYOUT_NETWORK"
  | "PAYOUT_BAD_RESPONSE";

export class PayoutError extends Error {
  constructor(
    public readonly code: PayoutErrorCode,
    message: string,
    public readonly httpStatus?: number,
    public readonly transient = false,
  ) {
    super(message);
    this.name = "PayoutError";
  }
}

export function isPayoutError(err: unknown): err is PayoutError {
  return err instanceof PayoutError;
}

/* =============================== helpers ================================ */

const DEFAULT_BASE_URL = "https://api.changenow.io/v2";
const DEFAULT_FUNDING_CURRENCY = "usdt";
const DEFAULT_FUNDING_NETWORK = "bsc";
const MAX_DECIMALS = 18;

/** Payout provider networks whose addresses are 0x-prefixed EVM addresses. */
const EVM_NETWORKS = new Set([
  "bsc",
  "eth",
  "ethereum",
  "polygon",
  "matic",
  "arbitrum",
  "base",
  "optimism",
  "op",
  "avax",
  "avalanche",
  "ftm",
  "fantom",
  "cro",
  "celo",
  "okc",
  "heco",
  "linea",
  "scroll",
  "zksync",
  "era",
  "blast",
  "mantle",
  "manta",
  "mode",
  "merlin",
]);

function isDecimal(value: string): boolean {
  return new RegExp(`^\\d+(\\.\\d{1,${MAX_DECIMALS}})?$`).test(value);
}

function positiveDecimal(value: string): boolean {
  return isDecimal(value) && /[1-9]/.test(value);
}

/** Convert a decimal string to 18-dp base units for comparison only. */
function units18(value: string): bigint {
  const [whole, frac = ""] = value.split(".");
  return BigInt(`${whole || "0"}${(frac + "0".repeat(MAX_DECIMALS)).slice(0, MAX_DECIMALS)}`);
}

function asDecimal(value: unknown): string | undefined {
  if (typeof value === "string") {
    const s = value.trim();
    return s && isDecimal(s) ? s : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    const s = value.toFixed(MAX_DECIMALS).replace(/0+$/, "").replace(/\.$/, "");
    return s === "" ? "0" : s;
  }
  return undefined;
}

function pickString(o: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const v = o[key];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return undefined;
}

function normalizeTicker(value: string, field: string): string {
  const v = value.trim().toLowerCase();
  if (!/^[a-z0-9]{2,20}$/.test(v)) {
    throw new PayoutError("PAYOUT_INVALID", `${field} is not a valid Payout provider ticker.`);
  }
  return v;
}

export function validatePayoutAddress(address: string, network: string): string {
  const a = address.trim();
  if (!a || /\s/.test(a) || a.length < 20 || a.length > 128) {
    throw new PayoutError("PAYOUT_INVALID", "Recipient address is empty or malformed.");
  }
  if (EVM_NETWORKS.has(network) && !/^0x[a-fA-F0-9]{40}$/.test(a)) {
    throw new PayoutError(
      "PAYOUT_INVALID",
      `Recipient address is not a valid ${network} address.`,
    );
  }
  if (network === "trx" && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) {
    throw new PayoutError("PAYOUT_INVALID", "Recipient address is not a valid TRON address.");
  }
  return a;
}

function validateRefundAddress(address: string): string {
  const a = address.trim();
  if (!isBep20Address(a)) {
    throw new PayoutError(
      "PAYOUT_INVALID",
      "Refund address must be a BEP20 address (the funding network).",
    );
  }
  return a;
}

function mapStatus(value: string | undefined): PayoutOrderStatus {
  switch ((value ?? "").trim().toLowerCase()) {
    case "new":
    case "waiting":
      return "waiting";
    case "confirming":
      return "confirming";
    case "exchanging":
      return "exchanging";
    case "sending":
      return "sending";
    case "finished":
    case "done":
    case "completed":
      return "finished";
    case "failed":
    case "error":
      return "failed";
    case "refunded":
      return "refunded";
    case "expired":
      return "expired";
    case "verifying":
      return "verifying";
    default:
      return "unknown";
  }
}

/* ================================ client =============================== */

export function multiAssetPayoutConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): MultiAssetPayoutConfig {
  return {
    apiKey: env.CHANGENOW_API_KEY?.trim() || undefined,
    linkId: env.CHANGENOW_LINK_ID?.trim() || undefined,
    baseUrl: env.CHANGENOW_BASE_URL?.trim() || undefined,
  };
}

export class ChangeNowPayoutClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly linkId?: string;
  private readonly fundingCurrency: string;
  private readonly fundingNetwork: string;

  constructor(
    private readonly http: PayoutHttp,
    config: MultiAssetPayoutConfig = {},
  ) {
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.linkId = config.linkId?.trim() || undefined;
    this.fundingCurrency = normalizeTicker(
      config.fundingCurrency ?? DEFAULT_FUNDING_CURRENCY,
      "fundingCurrency",
    );
    this.fundingNetwork = normalizeTicker(
      config.fundingNetwork ?? DEFAULT_FUNDING_NETWORK,
      "fundingNetwork",
    );
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      throw new PayoutError(
        "PAYOUT_NOT_CONFIGURED",
        "CHANGENOW_API_KEY is not set; multi-asset payouts are disabled.",
      );
    }
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.apiKey) headers["x-changenow-api-key"] = this.apiKey;
    return headers;
  }

  private async call(
    path: string,
    init: JsonHttpInit = {},
  ): Promise<Record<string, unknown>> {
    let res: PayoutHttpResponse;
    try {
      res = await this.http(`${this.baseUrl}${path}`, {
        ...init,
        headers: { ...this.headers(), ...(init.headers ?? {}) },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "network error";
      throw new PayoutError("PAYOUT_NETWORK", `Payout provider request failed: ${message}`, undefined, true);
    }

    if (res.status < 200 || res.status >= 300) {
      const body =
        res.body && typeof res.body === "object"
          ? (res.body as Record<string, unknown>)
          : {};
      const providerCode = pickString(body, "error", "code") ?? `HTTP_${res.status}`;
      const providerMessage =
        pickString(body, "message", "error") ?? `Payout provider returned HTTP ${res.status}.`;
      const transient = res.status === 429 || res.status >= 500;
      throw new PayoutError(
        "PAYOUT_PROVIDER",
        `${providerCode}: ${providerMessage}`,
        res.status,
        transient,
      );
    }

    if (!res.body || typeof res.body !== "object") {
      throw new PayoutError(
        "PAYOUT_BAD_RESPONSE",
        "Payout provider returned a non-JSON response.",
        res.status,
      );
    }
    return res.body as Record<string, unknown>;
  }

  /** Minimum funding amount (USDT) for this target asset. */
  async minimumFromAmount(target: PayoutAssetRef): Promise<string> {
    this.assertConfigured();
    const toCurrency = normalizeTicker(target.currency, "toCurrency");
    const toNetwork = normalizeTicker(target.network, "toNetwork");
    const query = new URLSearchParams({
      fromCurrency: this.fundingCurrency,
      fromNetwork: this.fundingNetwork,
      toCurrency,
      toNetwork,
      flow: "standard",
    });
    const data = await this.call(`/exchange/min-amount?${query.toString()}`);
    const min = asDecimal(data.minAmount);
    if (!min || !positiveDecimal(min)) {
      throw new PayoutError(
        "PAYOUT_BAD_RESPONSE",
        "Payout provider did not return a positive minimum amount.",
      );
    }
    return min;
  }

  /**
   * Estimate the output for `fromAmount` USDT. Throws if the amount is below
   * the provider minimum, so callers never create an order that cannot settle.
   */
  async quote(args: {
    target: PayoutAssetRef;
    fromAmount: string;
  }): Promise<PayoutQuote> {
    this.assertConfigured();
    const fromAmount = args.fromAmount.trim();
    if (!positiveDecimal(fromAmount)) {
      throw new PayoutError("PAYOUT_INVALID", "fromAmount must be a positive decimal.");
    }
    const toCurrency = normalizeTicker(args.target.currency, "toCurrency");
    const toNetwork = normalizeTicker(args.target.network, "toNetwork");

    const minFromAmount = await this.minimumFromAmount({ currency: toCurrency, network: toNetwork });
    if (units18(fromAmount) < units18(minFromAmount)) {
      throw new PayoutError(
        "PAYOUT_BELOW_MINIMUM",
        `Amount ${fromAmount} USDT is below the ${minFromAmount} USDT minimum for ${toCurrency}/${toNetwork}.`,
      );
    }

    const query = new URLSearchParams({
      fromCurrency: this.fundingCurrency,
      fromNetwork: this.fundingNetwork,
      toCurrency,
      toNetwork,
      fromAmount,
      flow: "standard",
      type: "direct",
    });
    if (this.linkId) query.set("linkId", this.linkId);

    const data = await this.call(`/exchange/estimated-amount?${query.toString()}`);
    const toAmount = asDecimal(data.toAmount);
    if (!toAmount || !positiveDecimal(toAmount)) {
      throw new PayoutError(
        "PAYOUT_BAD_RESPONSE",
        "Payout provider did not return a positive estimated output.",
      );
    }

    return {
      provider: "changenow",
      fromCurrency: this.fundingCurrency,
      fromNetwork: this.fundingNetwork,
      toCurrency,
      toNetwork,
      fromAmount,
      toAmount,
      minFromAmount,
      depositFee: asDecimal(data.depositFee),
      withdrawalFee: asDecimal(data.withdrawalFee),
      validUntil: pickString(data, "validUntil"),
      speedForecast: pickString(data, "transactionSpeedForecast"),
      warning: pickString(data, "warningMessage"),
      raw: data,
    };
  }

  /**
   * Create the exchange. The caller must then send exactly `fromAmount` USDT to
   * `payinAddress`; nothing moves from this method.
   */
  async createOrder(args: {
    target: PayoutAssetRef;
    fromAmount: string;
    recipientAddress: string;
    refundAddress?: string;
  }): Promise<PayoutOrder> {
    this.assertConfigured();
    const fromAmount = args.fromAmount.trim();
    if (!positiveDecimal(fromAmount)) {
      throw new PayoutError("PAYOUT_INVALID", "fromAmount must be a positive decimal.");
    }
    const toCurrency = normalizeTicker(args.target.currency, "toCurrency");
    const toNetwork = normalizeTicker(args.target.network, "toNetwork");
    const recipientAddress = validatePayoutAddress(args.recipientAddress, toNetwork);
    const refundAddress = args.refundAddress
      ? validateRefundAddress(args.refundAddress)
      : undefined;

    const body: Record<string, unknown> = {
      fromCurrency: this.fundingCurrency,
      fromNetwork: this.fundingNetwork,
      toCurrency,
      toNetwork,
      fromAmount,
      address: recipientAddress,
      flow: "standard",
      type: "direct",
    };
    if (refundAddress) body.refundAddress = refundAddress;
    if (this.linkId) body.linkId = this.linkId;

    const data = await this.call("/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    const id = pickString(data, "id");
    const payinAddress = pickString(data, "payinAddress");
    if (!id) {
      throw new PayoutError("PAYOUT_BAD_RESPONSE", "Payout provider did not return an order id.");
    }
    if (!payinAddress || !isBep20Address(payinAddress)) {
      throw new PayoutError(
        "PAYOUT_BAD_RESPONSE",
        "Payout provider did not return a valid BEP20 pay-in address.",
      );
    }

    return {
      provider: "changenow",
      id,
      payinAddress,
      payoutAddress: pickString(data, "payoutAddress") ?? recipientAddress,
      fromCurrency: this.fundingCurrency,
      fromNetwork: this.fundingNetwork,
      toCurrency,
      toNetwork,
      fromAmount: asDecimal(data.amount) ?? asDecimal(data.fromAmount) ?? fromAmount,
      toAmount: asDecimal(data.toAmount),
      status: pickString(data, "status") ?? "waiting",
      validUntil: pickString(data, "validUntil"),
      refundAddress,
      raw: data,
    };
  }

  /** Poll a payout order. Read-only; safe to call repeatedly. */
  async status(id: string): Promise<PayoutStatusResult> {
    this.assertConfigured();
    const orderId = id.trim();
    if (!orderId) {
      throw new PayoutError("PAYOUT_INVALID", "Order id is required.");
    }
    const query = new URLSearchParams({ id: orderId });
    const data = await this.call(`/exchange/by-id?${query.toString()}`);
    return {
      id: pickString(data, "id") ?? orderId,
      status: mapStatus(pickString(data, "status")),
      toAmount: asDecimal(data.toAmount),
      txHash: pickString(data, "payoutHash", "txHash"),
      raw: data,
    };
  }
}

/** Default fetch client that keeps the HTTP status and body. */
export function defaultPayoutHttp(): PayoutHttp {
  return async function http(url, init = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15_000);
    try {
      const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: init.headers,
        body: init.body,
        signal: controller.signal,
        cache: "no-store",
      });
      const text = await res.text();
      let body: unknown = text;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          /* keep the raw text */
        }
      }
      return { status: res.status, body };
    } finally {
      clearTimeout(timer);
    }
  };
}
