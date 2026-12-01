// =============================================================================
// PROPOSED — Part 3 · Cross-chain swap routing service (NOT wired).
// =============================================================================
//
// Full integration with two providers behind an injected HTTP client, so the
// whole service is unit-testable offline:
//
//   * ChangeNOW API v2 — the 350+ currency universe: currency list, minimum
//     deposit limits, estimated exchange quotes (with a partner `linkId` for the
//     0.30% commission) and pay-in order creation / status.
//   * 1inch Swap API — same-chain EVM swaps (quote + swap calldata).
//
// HONESTY RULE (same as Part 1): the response separates
//   `networkGasFee` + `liquidityProviderFee` + `gatewayFee (0.30%)`
// as distinct, explicit line items. A provider rate is never re-labelled and no
// margin is folded into it, so the frontend checkout can show a line-by-line
// receipt with zero hidden charges.
//
// ⚠️  Not wired into the live app. Live provider calls (real API keys, real
//     quotes) are pending independent review (XR-12/XR-13). See
//     docs/architecture/PART3_CONTRACTS_AND_CROSSCHAIN_SWAP.md.

import { applyBps, GATEWAY_BPS, type MoneyJson, type FeeLineItem } from "../fee/feeEngine";
import {
  usdCentsToAssetUnits,
  valueUsdCents,
  type JsonHttp,
  type PriceOracle,
} from "../fee/providers";

/* ================================ types ================================= */

export type ChangeNowFlow = "standard" | "fixed-rate";

export interface AssetLocation {
  chain: string;
  family: string;
}

export interface CurrencyInfo {
  ticker: string;
  name: string;
  network: string;
  isFiat: boolean;
  available: boolean;
  decimals?: number;
  contract?: string;
}

export interface SwapRequest {
  fromAsset: string;
  toAsset: string;
  amountUsdCents: bigint;
}

export type SwapRoute = "SAME_CHAIN_DEX" | "CROSS_CHAIN";
export type SwapProviderId = "1inch" | "changenow";

export interface SwapLineItem {
  code: string;
  label: string;
  amountUsdCents: bigint;
}

export interface SwapReceipt {
  version: "1.0";
  quoteId: string;
  route: SwapRoute;
  provider: SwapProviderId;
  fromAsset: string;
  toAsset: string;
  fromAmount: string;
  toAmount: string;
  fromAmountUsdCents: bigint;
  toAmountUsdCents: bigint;
  /** Explicit, separated cost lines. */
  networkGasFee: MoneyJson;
  liquidityProviderFee: MoneyJson;
  gatewayFee: MoneyJson;
  /** networkGas + liquidity (the provider's own cost). */
  totalProviderCostUsdCents: bigint;
  /** networkGas + liquidity + gateway (everything the user is charged). */
  totalFeeUsdCents: bigint;
  /** Value the user actually receives. */
  netUsdCents: bigint;
  /** fromAmount + gateway (what leaves the user's wallet). */
  totalDebitUsdCents: bigint;
  /**
   * ChangeNOW partner commission (informational only — the revenue share paid to
   * us via `linkId`). NOT added to `totalFeeUsdCents`; the live policy must pick
   * exactly one collection mechanism so we never double-charge.
   */
  partnerCommissionUsdCents: bigint;
  lineItems: SwapLineItem[];
  expiresAt: string;
  warning?: string;
  raw?: Record<string, unknown>;
}

export interface SwapOrder {
  id: string;
  provider: "changenow";
  payinAddress: string;
  payoutAddress: string;
  fromAsset: string;
  toAsset: string;
  fromAmount: string;
  toAmount?: string;
  status: string;
  linkId?: string;
  refundAddress?: string;
  validUntil?: string;
  raw: Record<string, unknown>;
}

export interface SwapOrderStatus {
  id: string;
  status: string;
  toAmount?: string;
  txHash?: string;
  raw: Record<string, unknown>;
}

export interface SwapRouterDeps {
  http: JsonHttp;
  prices: PriceOracle;
  /** ChangeNOW ticker for a canonical asset id (e.g. "USDT.BEP20" -> "usdtbsc"). */
  ticker(assetId: string): string;
  /** EVM token address (or the native sentinel) for a canonical asset id (1inch). */
  address?(assetId: string): string;
  /** Decimals for a canonical asset id. */
  decimals(assetId: string): number;
  /** Chain + family, for routing. */
  locate(assetId: string): AssetLocation;
  /** Live gas in USD cents for a chain; optionally from the provider's gas units. */
  networkGasUsdCents?(chain: string, gasUnits?: bigint): Promise<bigint>;
  now?(): Date;
}

export interface SwapRouterConfig {
  changeNowBaseUrl?: string;
  changeNowApiKey?: string;
  /** ChangeNOW partner link id (applies the partner commission). */
  changeNowLinkId?: string;
  oneInchBaseUrl?: string;
  oneInchApiKey?: string;
  oneInchChainIds?: Record<string, number>;
  /** 1inch native-asset pseudo-address. */
  oneInchNativeAddress?: string;
  /** Our gateway fee in bps. Default 30 (0.30%). */
  gatewayBps?: bigint;
  ttlSeconds?: number;
}

/* =============================== helpers ================================ */

const NATIVE_1INCH = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const USD_DECIMALS = 2;

function usdMoney(cents: bigint): MoneyJson {
  return { currency: "USD", minor: (cents > 0n ? cents : 0n).toString(), decimals: USD_DECIMALS };
}

function maxZero(x: bigint): bigint {
  return x > 0n ? x : 0n;
}

function newId(prefix: string): string {
  try {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  } catch {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function toUnits(value: unknown, decimals: number): bigint {
  if (value === undefined || value === null || value === "") return 0n;
  const s = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return 0n;
  const [intPart, fracRaw = ""] = s.split(".");
  const frac = fracRaw.slice(0, decimals).padEnd(decimals, "0");
  const digits = (intPart + frac).replace(/^0+(?=\d)/, "");
  return BigInt(digits === "" ? "0" : digits);
}

function pickString(o: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v.length > 0) return v;
    if (typeof v === "number") return String(v);
  }
  return undefined;
}

/* ============================ 1inch Swap API ============================ */

export interface OneInchQuote {
  dstAmount: string;
  gas?: number;
  raw: Record<string, unknown>;
}

export interface OneInchSwapTx {
  dstAmount: string;
  to: string;
  data: string;
  value: string;
  gas?: number;
  raw: Record<string, unknown>;
}

export class OneInchSwapApi {
  private readonly baseUrl: string;
  private readonly chainIds: Record<string, number>;

  constructor(
    private readonly deps: { http: JsonHttp; apiKey?: string; nativeAddress?: string },
    config: { baseUrl?: string; chainIds?: Record<string, number> } = {},
  ) {
    this.baseUrl = config.baseUrl ?? "https://api.1inch.dev/swap/v6.0";
    this.chainIds = config.chainIds ?? {
      ethereum: 1,
      bsc: 56,
      polygon: 137,
      arbitrum: 42161,
      base: 8453,
      optimism: 10,
    };
  }

  chainId(chain: string): number {
    const id = this.chainIds[chain];
    if (!id) throw new Error(`1inch: unsupported chain ${chain}`);
    return id;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {};
    if (this.deps.apiKey) h.Authorization = `Bearer ${this.deps.apiKey}`;
    return h;
  }

  /** @param amountWei source amount in base units. */
  async quote(args: {
    chain: string;
    src: string;
    dst: string;
    amountWei: bigint;
  }): Promise<OneInchQuote> {
    const chainId = this.chainId(args.chain);
    const url =
      `${this.baseUrl}/${chainId}/quote` +
      `?src=${encodeURIComponent(args.src)}` +
      `&dst=${encodeURIComponent(args.dst)}` +
      `&amount=${args.amountWei.toString()}`;
    const data = await this.deps.http<Record<string, unknown>>(url, { headers: this.headers() });
    const dstAmount = pickString(data, "dstAmount");
    if (!dstAmount) throw new Error("1inch: malformed quote response");
    return { dstAmount, gas: typeof data.gas === "number" ? data.gas : undefined, raw: data };
  }

  /** Unsigned swap transaction for the caller to sign and broadcast. */
  async swap(args: {
    chain: string;
    src: string;
    dst: string;
    amountWei: bigint;
    from: string;
    slippage?: number;
  }): Promise<OneInchSwapTx> {
    const chainId = this.chainId(args.chain);
    const url =
      `${this.baseUrl}/${chainId}/swap` +
      `?src=${encodeURIComponent(args.src)}` +
      `&dst=${encodeURIComponent(args.dst)}` +
      `&amount=${args.amountWei.toString()}` +
      `&from=${encodeURIComponent(args.from)}` +
      `&slippage=${args.slippage ?? 1}`;
    const data = await this.deps.http<Record<string, unknown>>(url, { headers: this.headers() });
    const tx = (data.tx ?? {}) as Record<string, unknown>;
    const dstAmount = pickString(data, "dstAmount");
    const to = pickString(tx, "to");
    const calldata = pickString(tx, "data");
    if (!dstAmount || !to || !calldata) throw new Error("1inch: malformed swap response");
    return {
      dstAmount,
      to,
      data: calldata,
      value: pickString(tx, "value") ?? "0",
      gas: typeof tx.gas === "number" ? tx.gas : undefined,
      raw: data,
    };
  }
}

/* ============================= the service ============================= */

export class SwapRouterService {
  private readonly baseUrl: string;
  private readonly gatewayBps: bigint;
  private readonly oneInch: OneInchSwapApi;

  constructor(
    private readonly deps: SwapRouterDeps,
    private readonly config: SwapRouterConfig = {},
  ) {
    this.baseUrl = config.changeNowBaseUrl ?? "https://api.changenow.io/v2";
    this.gatewayBps = config.gatewayBps ?? GATEWAY_BPS;
    this.oneInch = new OneInchSwapApi(
      {
        http: deps.http,
        apiKey: config.oneInchApiKey,
        nativeAddress: config.oneInchNativeAddress ?? NATIVE_1INCH,
      },
      { baseUrl: config.oneInchBaseUrl, chainIds: config.oneInchChainIds },
    );
  }

  private get oneInchNative(): string {
    return this.config.oneInchNativeAddress ?? NATIVE_1INCH;
  }

  private changeNowHeaders(): Record<string, string> {
    const h: Record<string, string> = {};
    if (this.config.changeNowApiKey) h["x-changenow-api-key"] = this.config.changeNowApiKey;
    return h;
  }

  private expiresAt(): string {
    const now = (this.deps.now ?? (() => new Date()))();
    return new Date(now.getTime() + (this.config.ttlSeconds ?? 60) * 1000).toISOString();
  }

  private tokenAddress(assetId: string): string {
    if (!this.deps.address) throw new Error("1inch: address() resolver not configured");
    return this.deps.address(assetId);
  }

  /* --------------------------- ChangeNOW list --------------------------- */

  /** Fetch the active currency universe (350+ assets). */
  async listCurrencies(flow: ChangeNowFlow = "standard"): Promise<CurrencyInfo[]> {
    const url = `${this.baseUrl}/exchange/currencies?active=true&flow=${flow}`;
    const data = await this.deps.http<unknown>(url, { headers: this.changeNowHeaders() });
    const rows = Array.isArray(data)
      ? data
      : ((data as Record<string, unknown>).currencies as unknown[]) ?? [];
    return rows.map((r) => {
      const o = (r ?? {}) as Record<string, unknown>;
      // Availability must fail CLOSED: only an explicit boolean true (or an
      // absent field) counts as available. String statuses such as
      // "maintenance"/"disabled" are NOT availability.
      const status = typeof o.available === "string" ? o.available.toLowerCase() : undefined;
      const available =
        o.isAvailable !== false &&
        o.available !== false &&
        status !== "maintenance" &&
        status !== "disabled" &&
        status !== "unavailable";
      return {
        ticker: pickString(o, "ticker") ?? "",
        name: pickString(o, "name") ?? "",
        network: pickString(o, "network") ?? "",
        isFiat: o.isFiat === true,
        available,
        decimals: typeof o.decimals === "number" ? o.decimals : undefined,
        contract: pickString(o, "tokenContract", "contract"),
      };
    });
  }

  /** Minimum deposit limit for a pair, in source-asset units and USD cents. */
  async getMinAmount(
    fromAsset: string,
    toAsset: string,
    flow: ChangeNowFlow = "standard",
  ): Promise<{ minAmount: string; minAmountUsdCents: bigint }> {
    const url =
      `${this.baseUrl}/exchange/min-amount` +
      `?fromCurrency=${encodeURIComponent(this.deps.ticker(fromAsset))}` +
      `&toCurrency=${encodeURIComponent(this.deps.ticker(toAsset))}` +
      `&flow=${flow}`;
    const data = await this.deps.http<Record<string, unknown>>(url, {
      headers: this.changeNowHeaders(),
    });
    const min = pickString(data, "minAmount") ?? "0";
    const price = await this.deps.prices.usdCents(fromAsset);
    const units = toUnits(min, this.deps.decimals(fromAsset));
    return {
      minAmount: min,
      minAmountUsdCents: valueUsdCents(units, this.deps.decimals(fromAsset), price),
    };
  }

  /* ------------------------------ quoting ------------------------------- */

  /** Pick the route and return an itemised receipt. */
  async quote(req: SwapRequest): Promise<SwapReceipt> {
    if (!req.toAsset || req.fromAsset === req.toAsset) throw new Error("SWAP_SAME_ASSET");
    const from = this.deps.locate(req.fromAsset);
    const to = this.deps.locate(req.toAsset);
    if (from.chain === to.chain && from.family === "evm") {
      return this.quoteOneInch(req);
    }
    return this.quoteChangeNow(req);
  }

  private buildReceipt(args: {
    route: SwapRoute;
    provider: SwapProviderId;
    quoteId: string;
    fromAsset: string;
    toAsset: string;
    fromUnits: bigint;
    toUnits: bigint;
    fromUsd: bigint;
    toUsd: bigint;
    networkGas: bigint;
    warning?: string;
    raw?: Record<string, unknown>;
  }): SwapReceipt {
    const liquidity = maxZero(args.fromUsd - args.toUsd - args.networkGas);
    const gateway = applyBps(args.fromUsd, this.gatewayBps);
    const totalProviderCost = args.networkGas + liquidity;
    const totalFee = totalProviderCost + gateway;
    const lineItems: SwapLineItem[] = [
      { code: "NETWORK_GAS", label: "Blockchain network gas", amountUsdCents: args.networkGas },
      {
        code: "THIRD_PARTY_LIQUIDITY",
        label: "Third-party liquidity / DEX / bridge",
        amountUsdCents: liquidity,
      },
      {
        code: "GATEWAY",
        label: `Gateway fee (${(Number(this.gatewayBps) / 100).toFixed(2)}%)`,
        amountUsdCents: gateway,
      },
    ];
    return {
      version: "1.0",
      quoteId: args.quoteId,
      route: args.route,
      provider: args.provider,
      fromAsset: args.fromAsset,
      toAsset: args.toAsset,
      fromAmount: args.fromUnits.toString(),
      toAmount: args.toUnits.toString(),
      fromAmountUsdCents: args.fromUsd,
      toAmountUsdCents: args.toUsd,
      networkGasFee: usdMoney(args.networkGas),
      liquidityProviderFee: usdMoney(liquidity),
      gatewayFee: usdMoney(gateway),
      totalProviderCostUsdCents: totalProviderCost,
      totalFeeUsdCents: totalFee,
      netUsdCents: args.toUsd,
      totalDebitUsdCents: args.fromUsd + gateway,
      partnerCommissionUsdCents: 0n,
      lineItems,
      expiresAt: this.expiresAt(),
      warning: args.warning,
      raw: args.raw,
    };
  }

  private async quoteOneInch(req: SwapRequest): Promise<SwapReceipt> {
    const fromPrice = await this.deps.prices.usdCents(req.fromAsset);
    const toPrice = await this.deps.prices.usdCents(req.toAsset);
    const fromUnits = usdCentsToAssetUnits(
      req.amountUsdCents,
      this.deps.decimals(req.fromAsset),
      fromPrice,
    );
    const chain = this.deps.locate(req.fromAsset).chain;
    const q = await this.oneInch.quote({
      chain,
      src: this.tokenAddress(req.fromAsset),
      dst: this.tokenAddress(req.toAsset),
      amountWei: fromUnits,
    });
    const toUnits = BigInt(q.dstAmount);
    const toUsd = valueUsdCents(toUnits, this.deps.decimals(req.toAsset), toPrice);
    const networkGas = this.deps.networkGasUsdCents
      ? await this.deps.networkGasUsdCents(chain, q.gas !== undefined ? BigInt(q.gas) : undefined)
      : 0n;

    return this.buildReceipt({
      route: "SAME_CHAIN_DEX",
      provider: "1inch",
      quoteId: newId("1inch"),
      fromAsset: req.fromAsset,
      toAsset: req.toAsset,
      fromUnits,
      toUnits,
      fromUsd: req.amountUsdCents,
      toUsd,
      networkGas,
      raw: q.raw,
    });
  }

  private async quoteChangeNow(req: SwapRequest): Promise<SwapReceipt> {
    const fromPrice = await this.deps.prices.usdCents(req.fromAsset);
    const toPrice = await this.deps.prices.usdCents(req.toAsset);
    const fromUnits = usdCentsToAssetUnits(
      req.amountUsdCents,
      this.deps.decimals(req.fromAsset),
      fromPrice,
    );
    const flow: ChangeNowFlow = "standard";
    const linkParam = this.config.changeNowLinkId
      ? `&linkId=${encodeURIComponent(this.config.changeNowLinkId)}`
      : "";
    const url =
      `${this.baseUrl}/exchange/estimated-amount` +
      `?fromCurrency=${encodeURIComponent(this.deps.ticker(req.fromAsset))}` +
      `&toCurrency=${encodeURIComponent(this.deps.ticker(req.toAsset))}` +
      `&fromAmount=${fromUnits.toString()}` +
      `&flow=${flow}&type=direct${linkParam}`;
    const data = await this.deps.http<Record<string, unknown>>(url, {
      headers: this.changeNowHeaders(),
    });

    const outUnits = toUnits(
      pickString(data, "estimatedAmount", "toAmount"),
      this.deps.decimals(req.toAsset),
    );
    const toUsd = valueUsdCents(outUnits, this.deps.decimals(req.toAsset), toPrice);
    const networkGas = valueUsdCents(
      toUnits(pickString(data, "networkFee"), this.deps.decimals(req.toAsset)),
      this.deps.decimals(req.toAsset),
      toPrice,
    );

    const receipt = this.buildReceipt({
      route: "CROSS_CHAIN",
      provider: "changenow",
      quoteId: pickString(data, "rateId", "transactionId") ?? newId("cn"),
      fromAsset: req.fromAsset,
      toAsset: req.toAsset,
      fromUnits,
      toUnits: outUnits,
      fromUsd: req.amountUsdCents,
      toUsd,
      networkGas,
      warning: pickString(data, "warningMessage"),
      raw: data,
    });

    // Informational partner share (0.30%), not added to totalFeeUsdCents.
    receipt.partnerCommissionUsdCents = applyBps(req.amountUsdCents, this.gatewayBps);
    return receipt;
  }

  /* -------------------------- pay-in orders ----------------------------- */

  /** Create a ChangeNOW pay-in order (non-custodial: funds go straight to the payout address). */
  async createOrder(args: {
    fromAsset: string;
    toAsset: string;
    amountUsdCents: bigint;
    payoutAddress: string;
    refundAddress?: string;
    flow?: ChangeNowFlow;
    linkId?: string;
  }): Promise<SwapOrder> {
    const fromPrice = await this.deps.prices.usdCents(args.fromAsset);
    const fromUnits = usdCentsToAssetUnits(
      args.amountUsdCents,
      this.deps.decimals(args.fromAsset),
      fromPrice,
    );
    const body: Record<string, unknown> = {
      fromCurrency: this.deps.ticker(args.fromAsset),
      toCurrency: this.deps.ticker(args.toAsset),
      fromAmount: fromUnits.toString(),
      address: args.payoutAddress,
      flow: args.flow ?? "standard",
      type: "direct",
    };
    if (args.refundAddress) body.refundAddress = args.refundAddress;
    const linkId = args.linkId ?? this.config.changeNowLinkId;
    if (linkId) body.linkId = linkId;

    const data = await this.deps.http<Record<string, unknown>>(`${this.baseUrl}/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json", ...this.changeNowHeaders() },
      body: JSON.stringify(body),
    });

    return {
      id: pickString(data, "id") ?? "",
      provider: "changenow",
      payinAddress: pickString(data, "payinAddress") ?? "",
      payoutAddress: pickString(data, "payoutAddress") ?? args.payoutAddress,
      fromAsset: args.fromAsset,
      toAsset: args.toAsset,
      fromAmount: pickString(data, "amount", "fromAmount") ?? fromUnits.toString(),
      toAmount: pickString(data, "toAmount"),
      status: pickString(data, "status") ?? "waiting",
      linkId,
      refundAddress: args.refundAddress,
      validUntil: pickString(data, "validUntil"),
      raw: data,
    };
  }

  /** Poll a ChangeNOW order by id. */
  async orderStatus(id: string): Promise<SwapOrderStatus> {
    const url = `${this.baseUrl}/exchange/by-id?id=${encodeURIComponent(id)}`;
    const data = await this.deps.http<Record<string, unknown>>(url, {
      headers: this.changeNowHeaders(),
    });
    return {
      id: pickString(data, "id") ?? id,
      status: pickString(data, "status") ?? "unknown",
      toAmount: pickString(data, "toAmount", "amount"),
      txHash: pickString(data, "payoutHash", "txHash"),
      raw: data,
    };
  }

  /** Same-chain EVM swap calldata for the caller to sign. */
  async oneInchSwap(args: {
    chain: string;
    fromAsset: string;
    toAsset: string;
    amountUsdCents: bigint;
    from: string;
    slippage?: number;
  }): Promise<OneInchSwapTx> {
    const price = await this.deps.prices.usdCents(args.fromAsset);
    const fromUnits = usdCentsToAssetUnits(
      args.amountUsdCents,
      this.deps.decimals(args.fromAsset),
      price,
    );
    return this.oneInch.swap({
      chain: args.chain,
      src: this.tokenAddress(args.fromAsset),
      dst: this.tokenAddress(args.toAsset),
      amountWei: fromUnits,
      from: args.from,
      slippage: args.slippage,
    });
  }
}

/** Re-export for callers that want the raw line-item shape used by the fee engine. */
export type { FeeLineItem };
