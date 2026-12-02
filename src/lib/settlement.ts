// Custodial settlement ledger.
//
// Money model (merchant-facing amounts are always USDT):
//   * the merchant lists a price ("baseAmount") in USD/USDT;
//   * the buyer may pay in any supported coin; the checkout converts that price
//     live and adds the gas + swap fees *in the buyer's coin* (see pricing.ts);
//   * the merchant is credited the full list price — the gateway takes its cut
//     at withdrawal time (COMMISSION_BPS), not at invoice creation;
//   * gas + swap fees paid by the buyer stay with the operator as the
//     conversion buffer;
//   * every USDT-BEP20 deposit is consolidated to the operator's address, while
//     other coins are swept/converted manually by the operator.
//
// Balances are derived from finished invoices, never stored as a mutable
// counter, so they cannot drift from the payment history.

import { prisma } from "./db";
import { findCurrency } from "./currencies";
import { formatUnits, parseUnits } from "./units";

export const SETTLEMENT_CURRENCY_ID = "USDT.BEP20";
export const SETTLEMENT_NETWORK = "BEP20";

/** 5% gateway commission, in basis points (5% = 500 bps), taken at withdrawal. */
export const COMMISSION_BPS = 500n;

/**
 * Merchants exempt from the gateway commission (0 bps). Matched by account
 * email, case-insensitively. This is an explicit allowlist so a specific
 * approved account pays no commission; everyone else keeps the standard rate.
 */
const ZERO_COMMISSION_EMAILS = new Set(["agarwalnaman240@gmail.com"]);

/** Commission (bps) for a merchant email: 0 for allowlisted accounts. */
export function commissionBpsForEmail(email: string | null | undefined): number {
  const e = (email ?? "").trim().toLowerCase();
  return e && ZERO_COMMISSION_EMAILS.has(e) ? 0 : Number(COMMISSION_BPS);
}

/** Default swap fee that covers converting a paid coin back to USDT (0.5%). */
export const DEFAULT_SWAP_FEE_BPS = 50;

/**
 * Reserved HD index for the BNB gas wallet. Invoice derivation indices are
 * allocated from 1 upwards, so this can never collide with a deposit address.
 */
export const GAS_DERIVATION_INDEX = 999_999;

export const SETTING_ADMIN_PAYOUT = "admin_payout_address";
export const SETTING_SWAP_FEE_BPS = "swap_fee_bps";
/** Legacy key kept only so old admin settings don't 500 on read. */
export const SETTING_NETWORK_FEE = "network_fee_usdt";

export type FeeMode = "payer" | "merchant";

export function isFeeMode(value: unknown): value is FeeMode {
  return value === "payer" || value === "merchant";
}

/** Loose BEP20/EVM address check (0x + 40 hex). */
export function isBep20Address(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

export function settlementDecimals(): number {
  return findCurrency(SETTLEMENT_CURRENCY_ID)?.decimals ?? 18;
}

/** Merchant-ledger amounts are always USD/USDT with 18 decimals. */
const USD_DECIMALS = 18;

function safeParse(value: string | null | undefined, decimals: number): bigint {
  if (!value) return 0n;
  try {
    return parseUnits(value, decimals);
  } catch {
    return 0n;
  }
}

/**
 * USD the merchant is credited for one invoice: what the buyer actually sent,
 * minus the gas + swap fees the gateway keeps, scaled by the quote's
 * USD-per-coin price.
 *
 * The price is recovered from the quote itself — `baseAmount` USD corresponds
 * to `amount - networkFee - feeAmount` coins — so no extra column is needed and
 * a payment that underpaid within tolerance credits proportionally less, while
 * an exact payment credits exactly the list price.
 */
export function creditedUsd(p: {
  decimals: number;
  amount: string;
  amountReceived: string;
  baseAmount: string;
  networkFee: string;
  feeAmount: string;
}): string {
  const d = p.decimals;
  const baseCoin =
    safeParse(p.amount, d) - safeParse(p.networkFee, d) - safeParse(p.feeAmount, d);
  if (baseCoin <= 0n) return p.baseAmount || "0";
  let recvNet =
    safeParse(p.amountReceived, d) - safeParse(p.networkFee, d) - safeParse(p.feeAmount, d);
  if (recvNet < 0n) recvNet = 0n;
  const baseUsd = safeParse(p.baseAmount, USD_DECIMALS);
  const creditUnits = (baseUsd * recvNet) / baseCoin;
  return formatUnits(creditUnits, USD_DECIMALS);
}

// ---------------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------------

export async function getSetting(key: string): Promise<string | null> {
  const row = await prisma.setting.findUnique({ where: { key }, select: { value: true } });
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await prisma.setting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

export async function getAdminPayoutAddress(): Promise<string | null> {
  const value = await getSetting(SETTING_ADMIN_PAYOUT);
  return value && isBep20Address(value) ? value.trim() : null;
}

/** Swap fee in basis points (100 = 1%). Clamped to a sane 0–20%. */
export async function getSwapFeeBps(): Promise<number> {
  const value = await getSetting(SETTING_SWAP_FEE_BPS);
  if (value) {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0 && n <= 2000) return Math.round(n);
  }
  return DEFAULT_SWAP_FEE_BPS;
}

// ---------------------------------------------------------------------------
// withdrawal commission (5%, taken when the merchant cashes out)
// ---------------------------------------------------------------------------

export type WithdrawalSplit = {
  /** Amount the merchant requested (gross), fixed string. */
  gross: string;
  /** Gateway commission, fixed string. */
  fee: string;
  /** What the merchant actually receives, fixed string. */
  net: string;
};

/**
 * Split one withdrawal into gross / commission / net payout.
 *
 * `bps` defaults to the standard rate, but callers pass a merchant-specific
 * rate (0 for approved commission-free accounts).
 */
export function splitWithdrawal(
  amount: string,
  decimals = settlementDecimals(),
  bps = Number(COMMISSION_BPS),
): WithdrawalSplit {
  const gross = safeParse(amount, decimals);
  const rate = BigInt(Math.max(0, Math.min(10_000, Math.round(bps))));
  const fee = (gross * rate) / 10_000n;
  const net = gross - fee;
  const f = (v: bigint) => formatUnits(v, decimals);
  return { gross: f(gross), fee: f(fee), net: f(net) };
}

// ---------------------------------------------------------------------------
// merchant balance (derived from the ledger)
// ---------------------------------------------------------------------------

export type MerchantSettlement = {
  /** Withdrawable now (finished + already consolidated to the operator). */
  available: string;
  /** Finished but not yet swept on-chain to the operator (BEP20 only). */
  pending: string;
  /** Lifetime net credited. */
  lifetime: string;
  /** Already requested (pending or paid). */
  withdrawn: string;
  /** USDT reserved or paid back to buyers as refunds. */
  refunded: string;
  /** Gateway commission rate applied to each withdrawal, in basis points. */
  commissionBps: number;
};

type MerchantLedger = {
  settled: bigint;
  pending: bigint;
  withdrawn: bigint;
  refunded: bigint;
  commissionBps: number;
};

/** Read the raw ledger totals for a merchant (in USDT base units). */
async function readLedger(merchantId: string): Promise<MerchantLedger> {
  const decimals = settlementDecimals();

  const [payments, withdrawals, refunds, merchant] = await Promise.all([
    prisma.payment.findMany({
      // `refunded` payments were credited before the refund; their net must stay
      // in `settled` so the refund reservation (below) nets them out to zero
      // instead of double-subtracting.
      where: { merchantId, status: { in: ["finished", "refunded"] } },
      select: {
        decimals: true,
        amount: true,
        amountReceived: true,
        baseAmount: true,
        networkFee: true,
        feeAmount: true,
        settledAt: true,
        currencyId: true,
      },
    }),
    prisma.withdrawal.findMany({
      // `sending`/`processing` are cross-asset rows whose USDT has left the hot
      // wallet but whose target-asset payout is not final yet. They must stay
      // reserved so the merchant cannot withdraw the same balance twice.
      where: { merchantId, status: { in: ["pending", "sending", "processing", "paid"] } },
      select: { amount: true },
    }),
    prisma.refund.findMany({
      where: { merchantId, status: { in: ["pending", "processing", "paid"] } },
      select: { amount: true },
    }),
    prisma.merchant.findUnique({
      where: { id: merchantId },
      select: { email: true },
    }),
  ]);

  let settled = 0n;
  let pending = 0n;
  for (const p of payments) {
    // Credit what the buyer actually paid, net of the gas + swap fees, so an
    // invoice that underpaid within tolerance credits the merchant less.
    const v = safeParse(creditedUsd(p), decimals);
    // USDT-BEP20 is auto-swept, so it only becomes available after the sweep.
    // Every other coin is held at an operator-controlled deposit address and is
    // credited immediately — the operator converts it manually.
    const isSwept = p.settledAt != null || p.currencyId !== SETTLEMENT_CURRENCY_ID;
    if (isSwept) settled += v;
    else pending += v;
  }

  let withdrawn = 0n;
  for (const w of withdrawals) withdrawn += safeParse(w.amount, decimals);

  // Refunds (requested, in progress or paid) are reserved out of the balance so
  // the merchant cannot withdraw money that is owed back to a buyer.
  let refunded = 0n;
  for (const r of refunds) refunded += safeParse(r.amount, decimals);

  return { settled, pending, withdrawn, refunded, commissionBps: commissionBpsForEmail(merchant?.email) };
}

export async function getMerchantSettlement(
  merchantId: string,
): Promise<MerchantSettlement> {
  const decimals = settlementDecimals();
  const { settled, pending, withdrawn, refunded, commissionBps } = await readLedger(merchantId);

  const reserved = withdrawn + refunded;
  const available = settled > reserved ? settled - reserved : 0n;
  const f = (v: bigint) => formatUnits(v, decimals);
  return {
    available: f(available),
    pending: f(pending),
    lifetime: f(settled + pending),
    withdrawn: f(withdrawn),
    refunded: f(refunded),
    commissionBps,
  };
}

/**
 * Whether a merchant's ledger is over-committed: their outstanding withdrawals
 * plus refunds exceed the funds actually credited. Used as a fail-closed
 * reconciliation after a withdrawal is created, to catch the narrow race where
 * two concurrent requests both pass the pre-check.
 */
export async function isOverCommitted(merchantId: string): Promise<boolean> {
  const { settled, withdrawn, refunded } = await readLedger(merchantId);
  return withdrawn + refunded > settled;
}

/** Fetch every row of a query, a page at a time (PostgREST caps page size). */
async function collectAll<T>(
  fetchPage: (take: number, skip: number) => Promise<T[]>,
): Promise<T[]> {
  const page = 1000;
  const out: T[] = [];
  let skip = 0;
  for (;;) {
    const chunk = await fetchPage(page, skip);
    out.push(...chunk);
    if (chunk.length < page) break;
    skip += page;
    if (skip >= 200_000) break;
  }
  return out;
}

/**
 * Total USDT the gateway still owes merchants (withdrawable + pending) across
 * every merchant, in base units. Summed with a few bulk queries so the 5-minute
 * cron does not fan out one read per merchant. Returns null if anything cannot
 * be read, so the caller fails closed instead of treating unknown money as
 * profit.
 */
export async function getTotalMerchantLiability(): Promise<bigint | null> {
  const decimals = settlementDecimals();
  type Agg = { settled: bigint; pending: bigint; withdrawn: bigint; refunded: bigint };
  try {
    const agg = new Map<string, Agg>();
    const get = (id: string): Agg => {
      let a = agg.get(id);
      if (!a) {
        a = { settled: 0n, pending: 0n, withdrawn: 0n, refunded: 0n };
        agg.set(id, a);
      }
      return a;
    };

    const payments = await collectAll((take, skip) =>
      prisma.payment.findMany({
        where: { status: { in: ["finished", "refunded"] } },
        select: {
          merchantId: true,
          currencyId: true,
          settledAt: true,
          decimals: true,
          amount: true,
          amountReceived: true,
          baseAmount: true,
          networkFee: true,
          feeAmount: true,
        },
        take,
        skip,
      }),
    );
    for (const p of payments) {
      const v = safeParse(creditedUsd(p), decimals);
      const isSwept = p.settledAt != null || p.currencyId !== SETTLEMENT_CURRENCY_ID;
      const a = get(p.merchantId);
      if (isSwept) a.settled += v;
      else a.pending += v;
    }

    const withdrawals = await collectAll((take, skip) =>
      prisma.withdrawal.findMany({
        where: { status: { in: ["pending", "sending", "processing", "paid"] } },
        select: { merchantId: true, amount: true },
        take,
        skip,
      }),
    );
    for (const w of withdrawals) get(w.merchantId).withdrawn += safeParse(w.amount, decimals);

    const refunds = await collectAll((take, skip) =>
      prisma.refund.findMany({
        where: { status: { in: ["pending", "processing", "paid"] } },
        select: { merchantId: true, amount: true },
        take,
        skip,
      }),
    );
    for (const r of refunds) get(r.merchantId).refunded += safeParse(r.amount, decimals);

    let total = 0n;
    for (const a of agg.values()) {
      const reserved = a.withdrawn + a.refunded;
      if (a.settled > reserved) total += a.settled - reserved;
      total += a.pending;
    }
    return total;
  } catch {
    return null;
  }
}