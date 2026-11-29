// =============================================================================
// PROPOSED — Part 1 route selection + provider adapters (NOT wired).
// =============================================================================
//
// Nothing imports this module into the live bundle. It is type-checked and
// unit-tested offline only. Every adapter calls the network *lazily* (inside
// `.quote()` / the injected deps), never at import time, so importing this file
// makes no request. See docs/architecture/PART1_TRANSPARENT_PAYMENTS.md.
//
// Two responsibilities:
//   1. routeFor()  — pure, deterministic choice of execution path.
//   2. adapters    — thin, injectable clients for the gas oracle, 1inch (EVM),
//                    Jupiter (Solana), ChangeNOW (cross-chain) and the monthly
//                    volume reader. All HTTP is injected so tests never hit the
//                    network.
//
// Fee honesty: an adapter returns the *raw* provider output (out amount, gas,
// price impact). The 0.30% swap-partner fee is added by the fee engine as its
// own line; an adapter must never fold a margin into the quoted rate.

import { findCurrency } from "../currencies";
import { parseUnits } from "../units";
import type {
  Chain,
  GasOracle,
  SwapQuoteProvider,
  SwapQuoteRequest,
  SwapQuoteResult,
  TxKind,
  VolumeReader,
} from "./feeEngine";

/* ============================== injected HTTP ============================= */

export interface JsonHttpInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

/** The only network primitive the adapters use — injected, so tests can stub it. */
export type JsonHttp = <T>(url: string, init?: JsonHttpInit) => Promise<T>;

/** Default fetch-based implementation (matches the live codebase style). */
export function defaultJsonHttp(): JsonHttp {
  return async function http<T>(url: string, init: JsonHttpInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 8000);
    try {
      const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: init.headers,
        body: init.body,
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  };
}

/* ============================== price oracle ============================== */

export interface PriceOracle {
  /** USD cents for one whole unit of `assetId` (a canonical currency id). */
  usdCents(assetId: string): Promise<bigint>;
}

/** Decimals for a canonical currency id; throws for an unknown asset. */
export function currencyDecimals(assetId: string): number {
  const c = findCurrency(assetId);
  if (!c) throw new Error(`Unknown asset: ${assetId}`);
  return c.decimals;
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

/** USD-cent value of `units` of an asset, given its per-unit price in cents. */
export function valueUsdCents(units: bigint, decimals: number, priceCents: bigint): bigint {
  if (units <= 0n || priceCents <= 0n) return 0n;
  return (units * priceCents) / 10n ** BigInt(decimals);
}

/** Asset base units worth `usdCents`, given the asset's per-unit price in cents. */
export function usdCentsToAssetUnits(
  usdCents: bigint,
  decimals: number,
  priceCents: bigint,
): bigint {
  if (priceCents <= 0n) throw new Error("Asset price unavailable");
  if (usdCents <= 0n) return 0n;
  return (usdCents * 10n ** BigInt(decimals)) / priceCents;
}

/* =============================== gas oracle ============================== */

export interface ChainGasConfig {
  /** Canonical native asset id (e.g. "BNB"). */
  nativeAsset: string;
  nativeDecimals: number;
  /**
   * Fee, in the chain's smallest unit, per operation. For EVM these are *gas
   * units* (multiplied by a live gas price); for non-EVM set `gasPriceRaw` -> 1
   * so this column is the whole fee in native smallest units.
   */
  baseUnits: Record<TxKind, bigint>;
}

/**
 * Conservative defaults. These are *estimates*, deliberately on the high side so
 * the dynamic minimum protects against dust; the live gas price multiplier still
 * comes from the chain.
 */
export const DEFAULT_CHAIN_GAS: Record<string, ChainGasConfig> = {
  bsc: {
    nativeAsset: "BNB",
    nativeDecimals: 18,
    baseUnits: { PAYIN: 65_000n, SWAP: 350_000n, PAYOUT: 65_000n },
  },
  polygon: {
    nativeAsset: "POL",
    nativeDecimals: 18,
    baseUnits: { PAYIN: 65_000n, SWAP: 400_000n, PAYOUT: 65_000n },
  },
  ethereum: {
    nativeAsset: "ETH",
    nativeDecimals: 18,
    baseUnits: { PAYIN: 65_000n, SWAP: 300_000n, PAYOUT: 65_000n },
  },
  tron: {
    nativeAsset: "TRX",
    nativeDecimals: 6,
    baseUnits: { PAYIN: 30_000_000n, SWAP: 100_000_000n, PAYOUT: 30_000_000n },
  },
  solana: {
    nativeAsset: "SOL",
    nativeDecimals: 9,
    baseUnits: { PAYIN: 5_000n, SWAP: 5_000n, PAYOUT: 5_000n },
  },
  bitcoin: {
    nativeAsset: "BTC",
    nativeDecimals: 8,
    baseUnits: { PAYIN: 10_000n, SWAP: 20_000n, PAYOUT: 10_000n },
  },
};

export interface GasOracleDeps {
  /** USD cents for one whole unit of the chain's native asset. */
  nativePriceUsdCents: (chain: Chain) => Promise<bigint>;
  /** Current gas price in the chain's smallest unit (wei / lamports / 1n). */
  gasPriceRaw: (chain: Chain) => Promise<bigint>;
  /** Override the per-operation fee estimate for a chain. */
  gasUnits?: (chain: Chain, kind: TxKind) => bigint;
  /** Override the chain table. */
  chains?: Record<string, ChainGasConfig>;
}

/**
 * Rounds the estimate UP (conservative): a gas estimate that is slightly high
 * only ever raises the dynamic minimum, never under-charges.
 */
export class ConfigurableGasOracle implements GasOracle {
  constructor(private readonly deps: GasOracleDeps) {}

  async estimateUsdCents(chain: Chain, kind: TxKind): Promise<bigint> {
    const table = this.deps.chains ?? DEFAULT_CHAIN_GAS;
    const cfg = table[chain];
    if (!cfg) return 0n;
    const units = this.deps.gasUnits?.(chain, kind) ?? cfg.baseUnits[kind];
    const price = await this.deps.gasPriceRaw(chain);
    const priceCents = await this.deps.nativePriceUsdCents(chain);
    if (units <= 0n || price <= 0n || priceCents <= 0n) return 0n;
    const denom = 10n ** BigInt(cfg.nativeDecimals);
    return (units * price * priceCents + denom - 1n) / denom;
  }
}

/** Build a native-price lookup from a PriceOracle + the chain table. */
export function nativePriceFromOracle(
  prices: PriceOracle,
  chains: Record<string, ChainGasConfig> = DEFAULT_CHAIN_GAS,
): (chain: Chain) => Promise<bigint> {
  return async (chain) => {
    const cfg = chains[chain];
    if (!cfg) return 0n;
    try {
      return await prices.usdCents(cfg.nativeAsset);
    } catch {
      return 0n;
    }
  };
}

/* ============================= DEX adapters ============================== */

export interface SwapAdapterDeps {
  http: JsonHttp;
  prices: PriceOracle;
  /** Provider ticker for a canonical asset id (e.g. "USDT.BEP20" -> "usdtbsc"). */
  ticker: (assetId: string) => string;
  /** Decimals for a canonical asset id. Defaults to the gateway currency table. */
  decimals?: (assetId: string) => number;
  /** Seconds a quote stays valid. Default 60. */
  ttlSeconds?: number;
}

function decimalsOf(deps: SwapAdapterDeps, assetId: string): number {
  return (deps.decimals ?? currencyDecimals)(assetId);
}

function expiryFrom(deps: SwapAdapterDeps): string {
  return new Date(Date.now() + (deps.ttlSeconds ?? 60) * 1000).toISOString();
}

/** 1inch v6 /quote response (only the fields we consume are typed). */
interface OneInchQuote {
  dstAmount: string;
  gas?: number;
}

export interface OneInchConfig {
  /** e.g. https://api.1inch.dev/swap/v6.0 */
  baseUrl?: string;
  /** Canonical chain name -> 1inch chain id (bsc=56, polygon=137, ethereum=1). */
  chainIds?: Record<string, number>;
  apiKey?: string;
}

/** Same-chain EVM swap via the 1inch aggregator. */
export class OneInchSwapProvider implements SwapQuoteProvider {
  private readonly baseUrl: string;
  private readonly chainIds: Record<string, number>;

  constructor(
    private readonly deps: SwapAdapterDeps,
    private readonly config: OneInchConfig = {},
  ) {
    this.baseUrl = config.baseUrl ?? "https://api.1inch.dev/swap/v6.0";
    this.chainIds = config.chainIds ?? { ethereum: 1, bsc: 56, polygon: 137 };
  }

  async quote(req: SwapQuoteRequest): Promise<SwapQuoteResult> {
    const chainId = this.chainIds[req.chain];
    if (!chainId) throw new Error(`1inch: unsupported chain ${req.chain}`);
    if (!req.toAsset) throw new Error("1inch: toAsset is required");

    const fromPrice = await this.deps.prices.usdCents(req.fromAsset);
    const toPrice = await this.deps.prices.usdCents(req.toAsset);
    const srcUnits = usdCentsToAssetUnits(
      req.amountUsdCents,
      decimalsOf(this.deps, req.fromAsset),
      fromPrice,
    );

    const url =
      `${this.baseUrl}/${chainId}/quote` +
      `?src=${encodeURIComponent(this.deps.ticker(req.fromAsset))}` +
      `&dst=${encodeURIComponent(this.deps.ticker(req.toAsset))}` +
      `&amount=${srcUnits.toString()}`;

    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    const data = await this.deps.http<OneInchQuote>(url, { headers });

    const outUnits = BigInt(data.dstAmount);
    const outCents = valueUsdCents(outUnits, decimalsOf(this.deps, req.toAsset), toPrice);
    const liquidity = maxZero(req.amountUsdCents - outCents);
    const impactBps =
      req.amountUsdCents > 0n ? (liquidity * 10_000n) / req.amountUsdCents : 0n;

    return {
      provider: "1inch",
      quoteId: newId("1inch"),
      liquidityFeeUsdCents: liquidity,
      priceImpactBps: impactBps,
      expiresAt: expiryFrom(this.deps),
      raw: data as unknown as Record<string, unknown>,
    };
  }
}

/** Jupiter quote response (only the fields we consume are typed). */
interface JupiterQuote {
  outAmount: string;
  priceImpactPct?: string;
}

export interface JupiterConfig {
  /** e.g. https://lite-api.jup.ag/swap/v1 */
  baseUrl?: string;
  slippageBps?: number;
}

/** Same-chain Solana swap via Jupiter. */
export class JupiterSwapProvider implements SwapQuoteProvider {
  private readonly baseUrl: string;

  constructor(
    private readonly deps: SwapAdapterDeps,
    private readonly config: JupiterConfig = {},
  ) {
    this.baseUrl = config.baseUrl ?? "https://lite-api.jup.ag/swap/v1";
  }

  async quote(req: SwapQuoteRequest): Promise<SwapQuoteResult> {
    if (req.chain !== "solana") throw new Error(`Jupiter: unsupported chain ${req.chain}`);
    if (!req.toAsset) throw new Error("Jupiter: toAsset is required");

    const fromPrice = await this.deps.prices.usdCents(req.fromAsset);
    const toPrice = await this.deps.prices.usdCents(req.toAsset);
    const inUnits = usdCentsToAssetUnits(
      req.amountUsdCents,
      decimalsOf(this.deps, req.fromAsset),
      fromPrice,
    );

    const url =
      `${this.baseUrl}/quote` +
      `?inputMint=${encodeURIComponent(this.deps.ticker(req.fromAsset))}` +
      `&outputMint=${encodeURIComponent(this.deps.ticker(req.toAsset))}` +
      `&amount=${inUnits.toString()}` +
      `&slippageBps=${this.config.slippageBps ?? 50}`;

    const data = await this.deps.http<JupiterQuote>(url);

    const outUnits = BigInt(data.outAmount);
    const outCents = valueUsdCents(outUnits, decimalsOf(this.deps, req.toAsset), toPrice);
    const liquidity = maxZero(req.amountUsdCents - outCents);
    const impactBps =
      data.priceImpactPct !== undefined
        ? BigInt(Math.round(Number(data.priceImpactPct) * 10_000))
        : req.amountUsdCents > 0n
          ? (liquidity * 10_000n) / req.amountUsdCents
          : 0n;

    // Solana base fee: 5000 lamports per signature, priced live.
    let gasCents = 0n;
    try {
      const solPrice = await this.deps.prices.usdCents("SOL");
      gasCents = (5_000n * solPrice + 10n ** 9n - 1n) / 10n ** 9n;
    } catch {
      gasCents = 0n;
    }

    return {
      provider: "jupiter",
      quoteId: newId("jup"),
      liquidityFeeUsdCents: liquidity,
      priceImpactBps: impactBps,
      networkGasUsdCents: gasCents,
      expiresAt: expiryFrom(this.deps),
      raw: data as unknown as Record<string, unknown>,
    };
  }
}

/** ChangeNOW v2 estimated-amount response (only consumed fields typed). */
interface ChangeNowEstimate {
  estimatedAmount?: string | number;
  transactionId?: string;
  rateId?: string;
  validUntil?: string;
  warningMessage?: string | null;
}

export interface ChangeNowConfig {
  /** e.g. https://api.changenow.io/v2 */
  baseUrl?: string;
  apiKey?: string;
  flow?: "standard" | "fixed-rate";
}

/** Cross-chain swap across 350+ assets via ChangeNOW. */
export class ChangeNowSwapProvider implements SwapQuoteProvider {
  private readonly baseUrl: string;

  constructor(
    private readonly deps: SwapAdapterDeps,
    private readonly config: ChangeNowConfig = {},
  ) {
    this.baseUrl = config.baseUrl ?? "https://api.changenow.io/v2";
  }

  async quote(req: SwapQuoteRequest): Promise<SwapQuoteResult> {
    if (!req.toAsset) throw new Error("ChangeNOW: toAsset is required");

    const fromPrice = await this.deps.prices.usdCents(req.fromAsset);
    const toPrice = await this.deps.prices.usdCents(req.toAsset);
    const fromUnits = usdCentsToAssetUnits(
      req.amountUsdCents,
      decimalsOf(this.deps, req.fromAsset),
      fromPrice,
    );

    const url =
      `${this.baseUrl}/exchange/estimated-amount` +
      `?fromCurrency=${encodeURIComponent(this.deps.ticker(req.fromAsset))}` +
      `&toCurrency=${encodeURIComponent(this.deps.ticker(req.toAsset))}` +
      `&fromAmount=${fromUnits.toString()}` +
      `&flow=${this.config.flow ?? "standard"}` +
      `&type=direct`;

    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers["x-changenow-api-key"] = this.config.apiKey;
    const data = await this.deps.http<ChangeNowEstimate>(url, { headers });

    const outUnits =
      data.estimatedAmount !== undefined
        ? parseUnits(String(data.estimatedAmount), decimalsOf(this.deps, req.toAsset))
        : 0n;
    const outCents = valueUsdCents(outUnits, decimalsOf(this.deps, req.toAsset), toPrice);
    const liquidity = maxZero(req.amountUsdCents - outCents);
    const impactBps =
      req.amountUsdCents > 0n ? (liquidity * 10_000n) / req.amountUsdCents : 0n;

    return {
      provider: "changenow",
      quoteId: data.transactionId ?? data.rateId ?? newId("cn"),
      liquidityFeeUsdCents: liquidity,
      priceImpactBps: impactBps,
      // ChangeNOW netting includes network cost inside the estimated amount, so
      // it is already reflected in `liquidity`; there is no separate gas line.
      expiresAt: data.validUntil ?? expiryFrom(this.deps),
      raw: data as unknown as Record<string, unknown>,
    };
  }
}

/* ============================= route selection =========================== */

export type RouteKind = "DIRECT" | "SAME_CHAIN_DEX" | "CROSS_CHAIN" | "PAYOUT";
export type ChainFamilyish = string;
export interface AssetLocation {
  family: ChainFamilyish;
  chain: string;
}

export interface RouteInput {
  intent: "PAYIN" | "SWAP" | "PAYOUT";
  fromAsset: string;
  toAsset?: string;
  /** Canonical id -> { family, chain }. */
  locate: (assetId: string) => AssetLocation;
}

/** Pure, deterministic route choice. */
export function routeFor(input: RouteInput): RouteKind {
  if (input.intent === "PAYOUT") return "PAYOUT";
  if (!input.toAsset || input.toAsset === input.fromAsset) return "DIRECT";
  const from = input.locate(input.fromAsset);
  const to = input.locate(input.toAsset);
  if (from.chain !== to.chain) return "CROSS_CHAIN";
  return "SAME_CHAIN_DEX";
}

/**
 * Delegates to the right swap adapter by route. The fee engine only sees a
 * single SwapQuoteProvider, so the engine stays provider-agnostic.
 */
export class SwapRouterProvider implements SwapQuoteProvider {
  constructor(
    private readonly deps: {
      locate: (assetId: string) => AssetLocation;
      oneInch?: SwapQuoteProvider;
      jupiter?: SwapQuoteProvider;
      changeNow?: SwapQuoteProvider;
    },
  ) {}

  async quote(req: SwapQuoteRequest): Promise<SwapQuoteResult> {
    const from = this.deps.locate(req.fromAsset);
    const to = req.toAsset ? this.deps.locate(req.toAsset) : from;

    if (from.chain !== to.chain) {
      if (!this.deps.changeNow) throw new Error("CROSS_CHAIN provider not configured");
      return this.deps.changeNow.quote(req);
    }
    if (from.family === "solana") {
      if (!this.deps.jupiter) throw new Error("JUPITER provider not configured");
      return this.deps.jupiter.quote(req);
    }
    if (!this.deps.oneInch) throw new Error("1INCH provider not configured");
    return this.deps.oneInch.quote(req);
  }
}

/* ============================ volume reader ============================= */

/** Structural delegate matching prisma.monthlyVolumeTracker.findUnique. */
export interface VolumeTrackerDelegate {
  findUnique(args: {
    where: { merchantId_period: { merchantId: string; period: string } };
  }): Promise<{ payinVolumeInrPaise: bigint | number | string } | null>;
}

/** "YYYY-MM" (UTC). */
export function monthPeriod(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Reads the merchant's settled pay-in volume for the current month, in INR
 * paise. Missing row = zero volume (a fresh month), never an error.
 */
export function createVolumeReader(
  delegate: VolumeTrackerDelegate,
  now: () => Date = () => new Date(),
): VolumeReader {
  return {
    async monthlyPayinVolumeInrPaise(merchantId: string): Promise<bigint> {
      const row = await delegate.findUnique({
        where: { merchantId_period: { merchantId, period: monthPeriod(now()) } },
      });
      if (!row) return 0n;
      const v = BigInt(row.payinVolumeInrPaise);
      return v > 0n ? v : 0n;
    },
  };
}

/** A reader that always reports zero (for a brand-new merchant / dry runs). */
export const zeroVolumeReader: VolumeReader = {
  async monthlyPayinVolumeInrPaise() {
    return 0n;
  },
};

/** A gas oracle that always reports zero (for quotes without a live chain). */
export const zeroGasOracle: GasOracle = {
  async estimateUsdCents() {
    return 0n;
  },
};

/* ============================== ticker map ============================== */

/** Default canonical-asset -> provider-ticker map for the common cases. */
export const DEFAULT_TICKER_MAP: Record<string, string> = {
  "USDT.BEP20": "usdtbsc",
  "USDT.ERC20": "usdterc20",
  "USDT.TRC20": "usdttrc20",
  "USDC.ERC20": "usdc",
  "USDC.SOL": "usdcsol",
  BTC: "btc",
  ETH: "eth",
  BNB: "bnb",
  POL: "matic",
  TRX: "trx",
  SOL: "sol",
  DOGE: "doge",
  LTC: "ltc",
  TON: "ton",
};

/** Look up a provider ticker, falling back to a lower-cased symbol. */
export function tickerFromMap(map: Record<string, string>, assetId: string): string {
  return map[assetId] ?? assetId.toLowerCase();
}
