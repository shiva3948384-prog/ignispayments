// =============================================================================
// Multi-currency acceptance gate (Phase 1) — provider-backed, fail-closed.
// =============================================================================
//
// "Acceptable" means the provider actually returned the asset as active AND its
// exchange minimum against the settlement asset could be read as a positive
// number. This module NEVER advertises a currency it did not verify.
//
// Gate order — every failure returns ZERO acceptable assets:
//   1. MULTI_CURRENCY_ENABLED must be "true" / "1"
//   2. CHANGENOW_API_KEY must be present
//   3. /exchange/currencies must succeed and include the settlement asset
//   4. every candidate's /exchange/min-amount must be a positive number
//
// Order creation, deposit watching and settlement are Phase 3 and are NOT
// implemented here. This module backs the catalogue/eligibility UI only; it does
// not move money and it is not imported by any live checkout path.

import { DEFAULT_TICKER_MAP, tickerFromMap, type JsonHttp } from "../fee/providers";
import {
  SwapRouterService,
  type ChangeNowFlow,
  type CurrencyInfo,
} from "./swapRouter.service";

export type MultiCurrencyStatus =
  | "DISABLED"
  | "PROVIDER_KEY_MISSING"
  | "PROVIDER_UNAVAILABLE"
  | "NO_ACCEPTABLE_ASSETS"
  | "VERIFIED";

export interface AcceptableAsset {
  /** Canonical key for this (symbol, network) row, e.g. "btc.btc". */
  id: string;
  /** Provider ticker, e.g. "btc". */
  ticker: string;
  name: string;
  /** Provider network code, e.g. "bsc". */
  network: string;
  /** Provider-reported minimum deposit, in source-asset units. */
  minAmount: string;
  /** Present only on a row that passed live verification. */
  liveVerified: true;
}

/** ChangeNOW v2 identifies an asset by (currency, network), never a compound ticker. */
export interface ChangeNowAssetRef {
  ticker: string;
  network: string;
}

export type RejectedReason =
  | "FIAT"
  | "UNAVAILABLE"
  | "EMPTY_TICKER"
  | "SETTLEMENT_ASSET"
  | "MIN_AMOUNT_MISSING"
  | "MIN_AMOUNT_INVALID";

export interface RejectedAsset {
  ticker: string;
  reason: RejectedReason;
}

export interface MultiCurrencyCatalogue {
  status: MultiCurrencyStatus;
  /** True ONLY when at least one asset was live-verified. */
  advertisedLive: boolean;
  /** Canonical asset every accepted currency is converted to. */
  settlementAsset: string;
  assets: AcceptableAsset[];
  rejected: RejectedAsset[];
  error?: string;
  fetchedAt?: string;
}

export interface MultiCurrencyConfig {
  enabled?: boolean;
  apiKey?: string;
  linkId?: string;
  baseUrl?: string;
  flow?: ChangeNowFlow;
  /** Canonical settlement asset. Defaults to USDT.BEP20. */
  settlementAsset?: string;
  /** Cap how many assets are verified (0 = verify all). */
  maxAssets?: number;
  /** Parallel provider calls while verifying minimums. Default 4. */
  concurrency?: number;
  now?(): Date;
}

const DEFAULT_SETTLEMENT = "USDT.BEP20";
const DEFAULT_BASE_URL = "https://api.changenow.io/v2";
const DEFAULT_FLOW: ChangeNowFlow = "standard";

/**
 * Canonical id -> ChangeNOW v2 (currency, network).
 *
 * v2 does NOT accept the v1-style compound ticker ("usdtbsc"); it wants
 * `fromCurrency=usdt&fromNetwork=bsc`. Kept explicit so the settlement target
 * can never silently drift.
 */
const SETTLEMENT_REFS: Record<string, ChangeNowAssetRef> = {
  "USDT.BEP20": { ticker: "usdt", network: "bsc" },
};

export function multiCurrencyConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): MultiCurrencyConfig {
  const flag = (env.MULTI_CURRENCY_ENABLED ?? "").trim().toLowerCase();
  return {
    enabled: flag === "true" || flag === "1",
    apiKey: env.CHANGENOW_API_KEY?.trim() || undefined,
    linkId: env.CHANGENOW_LINK_ID?.trim() || undefined,
    settlementAsset: env.SETTLEMENT_ASSET?.trim() || DEFAULT_SETTLEMENT,
  };
}

function closedCatalogue(
  status: Exclude<MultiCurrencyStatus, "VERIFIED">,
  settlementAsset: string,
  extra: Partial<MultiCurrencyCatalogue> = {},
): MultiCurrencyCatalogue {
  return {
    status,
    advertisedLive: false,
    settlementAsset,
    assets: [],
    rejected: [],
    ...extra,
  };
}

/** A positive decimal string: digits with at most one fractional part. */
function isPositiveDecimal(value: string | null): value is string {
  if (value === null) return false;
  const s = value.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return false;
  return Number(s) > 0;
}

/** Run `fn` over `items` with bounded concurrency, preserving input order. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Math.max(1, Math.min(limit, items.length || 1));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (;;) {
        const index = cursor++;
        if (index >= items.length) return;
        out[index] = await fn(items[index]);
      }
    }),
  );
  return out;
}

export class MultiCurrencyService {
  private readonly baseUrl: string;
  private readonly settlementAsset: string;
  private readonly flow: ChangeNowFlow;

  constructor(
    private readonly deps: { http: JsonHttp },
    private readonly config: MultiCurrencyConfig = {},
  ) {
    this.baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;
    this.settlementAsset = config.settlementAsset ?? DEFAULT_SETTLEMENT;
    this.flow = config.flow ?? DEFAULT_FLOW;
  }

  /**
   * Build a router purely for `listCurrencies()`. The catalogue path needs only
   * `http`; the price/decimals/locate resolvers are never called and are stubbed
   * to throw so an accidental use would fail loudly instead of silently.
   */
  private catalogueRouter(): SwapRouterService {
    const unused = (): never => {
      throw new Error("multi-currency catalogue does not use this dependency");
    };
    return new SwapRouterService(
      {
        http: this.deps.http,
        prices: { usdCents: unused },
        ticker: (assetId) => tickerFromMap(DEFAULT_TICKER_MAP, assetId),
        decimals: unused,
        locate: unused,
      },
      {
        changeNowBaseUrl: this.baseUrl,
        changeNowApiKey: this.config.apiKey,
        changeNowLinkId: this.config.linkId,
      },
    );
  }

  private settlementRef(): ChangeNowAssetRef | null {
    return SETTLEMENT_REFS[this.settlementAsset] ?? null;
  }

  private nowIso(): string {
    return (this.config.now ?? (() => new Date()))().toISOString();
  }

  /** Fetch and verify the acceptable currency set. Never throws for provider errors. */
  async catalogue(): Promise<MultiCurrencyCatalogue> {
    if (!this.config.enabled) {
      return closedCatalogue("DISABLED", this.settlementAsset);
    }
    if (!this.config.apiKey) {
      return closedCatalogue("PROVIDER_KEY_MISSING", this.settlementAsset);
    }

    let listed: CurrencyInfo[];
    try {
      listed = await this.catalogueRouter().listCurrencies(this.flow);
    } catch (err) {
      return closedCatalogue("PROVIDER_UNAVAILABLE", this.settlementAsset, {
        error: err instanceof Error ? err.message : String(err),
        fetchedAt: this.nowIso(),
      });
    }

    const settlement = this.settlementRef();
    if (!settlement) {
      return closedCatalogue("NO_ACCEPTABLE_ASSETS", this.settlementAsset, {
        error: `unknown settlement asset: ${this.settlementAsset}`,
        fetchedAt: this.nowIso(),
      });
    }
    const isSettlement = (a: CurrencyInfo): boolean =>
      a.ticker === settlement.ticker && a.network === settlement.network;
    const settlementPresent = listed.some(
      (a) => isSettlement(a) && a.available && !a.isFiat,
    );
    if (!settlementPresent) {
      return closedCatalogue("NO_ACCEPTABLE_ASSETS", this.settlementAsset, {
        rejected: [{ ticker: settlement.ticker, reason: "UNAVAILABLE" }],
        fetchedAt: this.nowIso(),
      });
    }

    const rejected: RejectedAsset[] = [];
    const candidates: CurrencyInfo[] = [];
    for (const asset of listed) {
      if (!asset.ticker) {
        rejected.push({ ticker: "", reason: "EMPTY_TICKER" });
      } else if (isSettlement(asset)) {
        rejected.push({ ticker: asset.ticker, reason: "SETTLEMENT_ASSET" });
      } else if (asset.isFiat) {
        rejected.push({ ticker: asset.ticker, reason: "FIAT" });
      } else if (!asset.available) {
        rejected.push({ ticker: asset.ticker, reason: "UNAVAILABLE" });
      } else {
        candidates.push(asset);
      }
    }

    const maxAssets = this.config.maxAssets ?? 0;
    const bounded = maxAssets > 0 ? candidates.slice(0, maxAssets) : candidates;

    const verified = await mapLimit(
      bounded,
      this.config.concurrency ?? 4,
      async (asset) => {
        const min = await this.minAmount(asset);
        if (min === null) {
          return { asset, ok: false as const, reason: "MIN_AMOUNT_MISSING" as const };
        }
        if (!isPositiveDecimal(min)) {
          return { asset, ok: false as const, reason: "MIN_AMOUNT_INVALID" as const };
        }
        return { asset, ok: true as const, min };
      },
    );

    const assets: AcceptableAsset[] = [];
    for (const result of verified) {
      if (result.ok) {
        assets.push({
          id: `${result.asset.ticker}.${result.asset.network}`,
          ticker: result.asset.ticker,
          name: result.asset.name,
          network: result.asset.network,
          minAmount: result.min,
          liveVerified: true,
        });
      } else {
        rejected.push({ ticker: result.asset.ticker, reason: result.reason });
      }
    }
    assets.sort((a, b) => a.id.localeCompare(b.id));

    if (assets.length === 0) {
      return {
        status: "NO_ACCEPTABLE_ASSETS",
        advertisedLive: false,
        settlementAsset: this.settlementAsset,
        assets: [],
        rejected,
        fetchedAt: this.nowIso(),
      };
    }

    return {
      status: "VERIFIED",
      advertisedLive: true,
      settlementAsset: this.settlementAsset,
      assets,
      rejected,
      fetchedAt: this.nowIso(),
    };
  }

  /** Read the provider minimum for `asset` -> settlement. Null when unavailable. */
  private async minAmount(asset: CurrencyInfo): Promise<string | null> {
    const settlement = this.settlementRef();
    if (!settlement) return null;
    const url =
      `${this.baseUrl}/exchange/min-amount` +
      `?fromCurrency=${encodeURIComponent(asset.ticker)}` +
      `&fromNetwork=${encodeURIComponent(asset.network)}` +
      `&toCurrency=${encodeURIComponent(settlement.ticker)}` +
      `&toNetwork=${encodeURIComponent(settlement.network)}` +
      `&flow=${this.flow}`;
    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers["x-changenow-api-key"] = this.config.apiKey;
    try {
      const data = await this.deps.http<Record<string, unknown>>(url, { headers });
      const value = data.minAmount ?? data.min_amount;
      if (typeof value === "string" || typeof value === "number") return String(value);
      return null;
    } catch {
      return null;
    }
  }
}
