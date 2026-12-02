// Cross-chain pay-in client — ChangeNOW API v2.
//
// A buyer pays in any catalogue asset; the provider converts it to USDT-BEP20
// and forwards it to the gateway's settlement address. This module is the
// provider boundary only: it quotes the crypto amount needed for a USD invoice,
// creates the exchange, and polls its status. It never signs or sends funds.
//
// ChangeNOW v2 `type=direct` requires `fromAmount` (live probe: `toAmount`
// returns "fromAmount is required for direct type"), so the USD invoice is
// converted into a crypto amount by iterating the estimate:
//
//   min -> estimate(min) -> scale to target -> estimate -> adjust once more
//
// Everything is fail-closed: no API key, no positive minimum, no positive
// output, or a non-BEP20 settlement address means no order is created.

import type { JsonHttpInit } from "../fee/providers";
import { isBep20Address } from "../settlement";
import { defaultPayoutHttp, type PayoutHttp, type PayoutHttpResponse } from "../payout/multiAssetPayout";

/* ================================ types ================================= */

export type PayinHttp = PayoutHttp;
export type PayinHttpResponse = PayoutHttpResponse;

export interface CrossChainPayinConfig {
  apiKey?: string;
  linkId?: string;
  baseUrl?: string;
  /** Settlement leg. Fixed to the gateway's accounting asset. */
  settlementCurrency?: string;
  settlementNetwork?: string;
}

export type PayinAssetRef = {
  /** ChangeNOW ticker, lowercase. */
  currency: string;
  /** ChangeNOW network, lowercase. */
  network: string;
};

export interface PayinQuote {
  provider: "changenow";
  fromCurrency: string;
  fromNetwork: string;
  toCurrency: string;
  toNetwork: string;
  /** Crypto amount the buyer must send. */
  fromAmount: string;
  /** USDT expected at the settlement address. */
  toAmount: string;
  minFromAmount: string;
  depositFee?: string;
  withdrawalFee?: string;
  validUntil?: string;
  speedForecast?: string;
  warning?: string;
  raw: Record<string, unknown>;
}

export interface PayinOrder {
  provider: "changenow";
  id: string;
  /** Address on the buyer's network that receives the deposit. */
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
  /** Memo/destination tag required by some pay-in networks. */
  payinExtraId?: string;
  raw: Record<string, unknown>;
}

export type PayinStatus =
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

export interface PayinStatusResult {
  id: string;
  status: PayinStatus;
  toAmount?: string;
  /** Actual amount received in the buyer's asset, when the provider reports it. */
  payinReceived?: string;
  txHash?: string;
  payinHash?: string;
  raw: Record<string, unknown>;
}

export type PayinErrorCode =
  | "PAYIN_NOT_CONFIGURED"
  | "PAYIN_INVALID"
  | "PAYIN_BELOW_MINIMUM"
  | "PAYIN_NO_QUOTE"
  | "PAYIN_PROVIDER"
  | "PAYIN_NETWORK"
  | "PAYIN_BAD_RESPONSE";

export class PayinError extends Error {
  constructor(
    public readonly code: PayinErrorCode,
    message: string,
    public readonly httpStatus?: number,
    public readonly transient = false,
  ) {
    super(message);
    this.name = "PayinError";
  }
}

export function isPayinError(err: unknown): err is PayinError {
  return err instanceof PayinError;
}

/* =============================== helpers ================================ */

const DEFAULT_BASE_URL = "https://api.changenow.io/v2";
const DEFAULT_SETTLEMENT_CURRENCY = "usdt";
const DEFAULT_SETTLEMENT_NETWORK = "bsc";
const SCALE = 18;
const MAX_DECIMALS = 18;

function isDecimal(value: string): boolean {
  return new RegExp(`^\\d+(\\.\\d{1,${MAX_DECIMALS}})?$`).test(value);
}

function positiveDecimal(value: string): boolean {
  return isDecimal(value) && /[1-9]/.test(value);
}

function units(value: string): bigint {
  const [whole, frac = ""] = value.split(".");
  return BigInt(`${whole || "0"}${(frac + "0".repeat(SCALE)).slice(0, SCALE)}`);
}

function formatUnits18(value: bigint): string {
  const negative = value < 0n;
  const s = (negative ? -value : value).toString().padStart(SCALE + 1, "0");
  const whole = s.slice(0, s.length - SCALE);
  const frac = s.slice(s.length - SCALE).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) return 0n;
  return (a + b - 1n) / b;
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

function ticker(value: string, field: string): string {
  const v = value.trim().toLowerCase();
  if (!/^[a-z0-9]{2,20}$/.test(v)) {
    throw new PayinError("PAYIN_INVALID", `${field} is not a valid ChangeNOW ticker.`);
  }
  return v;
}

function mapStatus(value: string | undefined): PayinStatus {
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

export function crossChainPayinConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): CrossChainPayinConfig {
  return {
    apiKey: env.CHANGENOW_API_KEY?.trim() || undefined,
    linkId: env.CHANGENOW_LINK_ID?.trim() || undefined,
    baseUrl: env.CHANGENOW_BASE_URL?.trim() || undefined,
  };
}

export class ChangeNowPayinClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly linkId?: string;
  private readonly settlementCurrency: string;
  private readonly settlementNetwork: string;

  constructor(
    private readonly http: PayinHttp,
    config: CrossChainPayinConfig = {},
  ) {
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.apiKey = config.apiKey?.trim() || undefined;
    this.linkId = config.linkId?.trim() || undefined;
    this.settlementCurrency = ticker(
      config.settlementCurrency ?? DEFAULT_SETTLEMENT_CURRENCY,
      "settlementCurrency",
    );
    this.settlementNetwork = ticker(
      config.settlementNetwork ?? DEFAULT_SETTLEMENT_NETWORK,
      "settlementNetwork",
    );
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      throw new PayinError(
        "PAYIN_NOT_CONFIGURED",
        "Cross-chain pay-in is not configured.",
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
    let res: PayinHttpResponse;
    try {
      res = await this.http(`${this.baseUrl}${path}`, {
        ...init,
        headers: { ...this.headers(), ...(init.headers ?? {}) },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "network error";
      throw new PayinError(
        "PAYIN_NETWORK",
        `Pay-in provider request failed: ${message}`,
        undefined,
        true,
      );
    }

    if (res.status < 200 || res.status >= 300) {
      const body =
        res.body && typeof res.body === "object"
          ? (res.body as Record<string, unknown>)
          : {};
      const code = pickString(body, "error", "code") ?? `HTTP_${res.status}`;
      const message =
        pickString(body, "message", "error") ??
        `Pay-in provider returned HTTP ${res.status}.`;
      throw new PayinError(
        "PAYIN_PROVIDER",
        `${code}: ${message}`,
        res.status,
        res.status === 429 || res.status >= 500,
      );
    }

    if (!res.body || typeof res.body !== "object") {
      throw new PayinError(
        "PAYIN_BAD_RESPONSE",
        "Pay-in provider returned a non-JSON response.",
        res.status,
      );
    }
    return res.body as Record<string, unknown>;
  }

  async minimumFromAmount(asset: PayinAssetRef): Promise<string> {
    this.assertConfigured();
    const fromCurrency = ticker(asset.currency, "fromCurrency");
    const fromNetwork = ticker(asset.network, "fromNetwork");
    const query = new URLSearchParams({
      fromCurrency,
      fromNetwork,
      toCurrency: this.settlementCurrency,
      toNetwork: this.settlementNetwork,
      flow: "standard",
    });
    const data = await this.call(`/exchange/min-amount?${query.toString()}`);
    const min = asDecimal(data.minAmount);
    if (!min || !positiveDecimal(min)) {
      throw new PayinError(
        "PAYIN_BAD_RESPONSE",
        "Pay-in provider did not return a positive minimum.",
      );
    }
    return min;
  }

  private async estimate(
    asset: PayinAssetRef,
    fromAmount: string,
  ): Promise<Record<string, unknown>> {
    const fromCurrency = ticker(asset.currency, "fromCurrency");
    const fromNetwork = ticker(asset.network, "fromNetwork");
    const query = new URLSearchParams({
      fromCurrency,
      fromNetwork,
      toCurrency: this.settlementCurrency,
      toNetwork: this.settlementNetwork,
      fromAmount,
      flow: "standard",
      type: "direct",
    });
    if (this.linkId) query.set("linkId", this.linkId);
    return this.call(`/exchange/estimated-amount?${query.toString()}`);
  }

  /**
   * Find the crypto amount that yields at least `targetUsd` USDT.
   *
   * The provider requires `fromAmount`, so we solve for it:
   *   1. quote the minimum;
   *   2. scale linearly to the USD target;
   *   3. quote that, and adjust once more if the provider came in short.
   */
  async quoteForUsd(args: {
    asset: PayinAssetRef;
    targetUsd: string;
  }): Promise<PayinQuote> {
    this.assertConfigured();
    const target = args.targetUsd.trim();
    if (!positiveDecimal(target)) {
      throw new PayinError("PAYIN_INVALID", "targetUsd must be a positive decimal.");
    }
    const targetUnits = units(target);
    const minFromAmount = await this.minimumFromAmount(args.asset);
    const minFirst = await this.estimate(args.asset, minFromAmount);
    const minTo = asDecimal(minFirst.toAmount);
    if (!minTo || !positiveDecimal(minTo)) {
      throw new PayinError(
        "PAYIN_BAD_RESPONSE",
        "Pay-in provider returned no output for the minimum.",
      );
    }

    let fromScaled = ceilDiv(units(minFromAmount) * targetUnits, units(minTo));
    if (fromScaled < units(minFromAmount)) fromScaled = units(minFromAmount);
    let fromAmount = formatUnits18(fromScaled);
    let data = await this.estimate(args.asset, fromAmount);
    let toAmount = asDecimal(data.toAmount);

    if (!toAmount || !positiveDecimal(toAmount)) {
      throw new PayinError("PAYIN_NO_QUOTE", "Pay-in provider returned no quote.");
    }

    // Fees are fixed, so linear scaling overshoots when the minimum quote is
    // fee-dominated. Adjust in both directions until the output is within ~2%
    // of the target (or the provider minimum is reached).
    const maxOut = (targetUnits * 102n) / 100n;
    for (let i = 0; i < 4; i++) {
      const toUnits = units(toAmount);
      if (toUnits >= targetUnits && toUnits <= maxOut) break;

      fromScaled =
        toUnits < targetUnits
          ? ceilDiv(units(fromAmount) * targetUnits * 1001n, toUnits * 1000n)
          : ceilDiv(units(fromAmount) * targetUnits * 999n, toUnits * 1000n);
      const clamped = fromScaled < units(minFromAmount);
      if (clamped) fromScaled = units(minFromAmount);

      const nextAmount = formatUnits18(fromScaled);
      if (nextAmount === fromAmount) break;
      fromAmount = nextAmount;
      data = await this.estimate(args.asset, fromAmount);
      const nextTo = asDecimal(data.toAmount);
      if (!nextTo || !positiveDecimal(nextTo)) {
        throw new PayinError("PAYIN_NO_QUOTE", "Pay-in provider returned no quote.");
      }
      toAmount = nextTo;
      if (clamped) break;
    }

    if (units(fromAmount) < units(minFromAmount)) {
      throw new PayinError(
        "PAYIN_BELOW_MINIMUM",
        `Amount is below the ${minFromAmount} minimum for ${args.asset.currency}/${args.asset.network}.`,
      );
    }

    return {
      provider: "changenow",
      fromCurrency: args.asset.currency.toLowerCase(),
      fromNetwork: args.asset.network.toLowerCase(),
      toCurrency: this.settlementCurrency,
      toNetwork: this.settlementNetwork,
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
   * Create the exchange. Returns the address the buyer must fund; no funds are
   * moved by this call.
   */
  async createOrder(args: {
    asset: PayinAssetRef;
    fromAmount: string;
    payoutAddress: string;
  }): Promise<PayinOrder> {
    this.assertConfigured();
    const fromAmount = args.fromAmount.trim();
    if (!positiveDecimal(fromAmount)) {
      throw new PayinError("PAYIN_INVALID", "fromAmount must be a positive decimal.");
    }
    const payoutAddress = args.payoutAddress.trim();
    if (!isBep20Address(payoutAddress)) {
      throw new PayinError(
        "PAYIN_INVALID",
        "Settlement address must be a BEP20 address.",
      );
    }

    const fromCurrency = ticker(args.asset.currency, "fromCurrency");
    const fromNetwork = ticker(args.asset.network, "fromNetwork");
    const body: Record<string, unknown> = {
      fromCurrency,
      fromNetwork,
      toCurrency: this.settlementCurrency,
      toNetwork: this.settlementNetwork,
      fromAmount,
      address: payoutAddress,
      flow: "standard",
      type: "direct",
    };
    if (this.linkId) body.linkId = this.linkId;

    const data = await this.call("/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    const id = pickString(data, "id");
    const payinAddress = pickString(data, "payinAddress");
    if (!id) {
      throw new PayinError("PAYIN_BAD_RESPONSE", "Pay-in provider returned no order id.");
    }
    if (!payinAddress || payinAddress.length < 20 || payinAddress.length > 128) {
      throw new PayinError(
        "PAYIN_BAD_RESPONSE",
        "Pay-in provider returned an invalid deposit address.",
      );
    }

    return {
      provider: "changenow",
      id,
      payinAddress,
      payoutAddress: pickString(data, "payoutAddress") ?? payoutAddress,
      fromCurrency,
      fromNetwork,
      toCurrency: this.settlementCurrency,
      toNetwork: this.settlementNetwork,
      fromAmount: asDecimal(data.amount) ?? asDecimal(data.fromAmount) ?? fromAmount,
      toAmount: asDecimal(data.toAmount),
      status: pickString(data, "status") ?? "waiting",
      validUntil: pickString(data, "validUntil"),
      payinExtraId: pickString(data, "payinExtraId", "payinTag", "memo"),
      raw: data,
    };
  }

  async status(id: string): Promise<PayinStatusResult> {
    this.assertConfigured();
    const orderId = id.trim();
    if (!orderId) {
      throw new PayinError("PAYIN_INVALID", "Order id is required.");
    }
    const query = new URLSearchParams({ id: orderId });
    const data = await this.call(`/exchange/by-id?${query.toString()}`);
    return {
      id: pickString(data, "id") ?? orderId,
      status: mapStatus(pickString(data, "status")),
      toAmount: asDecimal(data.toAmount),
      payinReceived: asDecimal(data.amount) ?? asDecimal(data.fromAmount),
      txHash: pickString(data, "payoutHash", "txHash"),
      payinHash: pickString(data, "payinHash"),
      raw: data,
    };
  }
}

export { defaultPayoutHttp };
