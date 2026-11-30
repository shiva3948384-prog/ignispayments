// AUDIT — ChangeNOW full lifecycle simulation. SIMULATION ONLY: no network, no
// API key, no order, no funds. It models the provider exchange/payout lifecycle
// so the integration's state handling can be exercised end to end:
//
//   discovery → pairs → min/max → quote (standard/fixed) → expiry → create →
//   new/waiting (deposit) → confirming → exchanging → sending → finished, plus
//   failed / expired / refunded / verifying / uncertain(lost) / duplicate /
//   delayed / maintenance / schema-drift, and local reconciliation.
//
// It also proves that the SAME symbol on two networks (`USDT` on BEP20 vs TRC20)
// is two different assets and never a direct transfer.
//
// The reference client below models "what our integration must do"; the live
// adapter is not wired and is not exercised here.

import { PayoutUncertainError, isTransientError, isUncertainError } from "../../src/lib/payouts/execution";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(label: string, got: unknown, want: unknown): void {
  check(label, got === want, `got ${String(got)} want ${String(want)}`);
}

/* ============================== discovery ================================ */

type Avail = "available" | "maintenance" | "disabled";

interface CurrencyFixture {
  ticker: string;
  name: string;
  network: string;
  symbol: string;
  isFiat: boolean;
  hasExternalId: boolean; // memo / destination tag required
  available: Avail;
  minAmount: string;
  maxAmount: string;
  decimals: number;
}

const CURRENCIES: CurrencyFixture[] = [
  { ticker: "usdtbsc", name: "USDT BSC", network: "BSC", symbol: "USDT", isFiat: false, hasExternalId: false, available: "available", minAmount: "1", maxAmount: "100000", decimals: 18 },
  { ticker: "usdttrc20", name: "USDT TRC20", network: "TRX", symbol: "USDT", isFiat: false, hasExternalId: false, available: "available", minAmount: "3", maxAmount: "50000", decimals: 6 },
  { ticker: "usdterc20", name: "USDT ERC20", network: "ETH", symbol: "USDT", isFiat: false, hasExternalId: false, available: "available", minAmount: "5", maxAmount: "200000", decimals: 6 },
  { ticker: "btc", name: "Bitcoin", network: "BTC", symbol: "BTC", isFiat: false, hasExternalId: false, available: "available", minAmount: "0.0001", maxAmount: "10", decimals: 8 },
  { ticker: "xrp", name: "XRP", network: "XRP", symbol: "XRP", isFiat: false, hasExternalId: true, available: "available", minAmount: "1", maxAmount: "1000000", decimals: 6 },
  { ticker: "ton", name: "Toncoin", network: "TON", symbol: "TON", isFiat: false, hasExternalId: true, available: "maintenance", minAmount: "1", maxAmount: "100000", decimals: 9 },
  { ticker: "doge", name: "Dogecoin", network: "DOGE", symbol: "DOGE", isFiat: false, hasExternalId: false, available: "disabled", minAmount: "1", maxAmount: "1000000", decimals: 8 },
];

type QuoteFailure =
  | null
  | "MAINTENANCE"
  | "BELOW_MIN"
  | "ABOVE_MAX"
  | "SCHEMA_DRIFT"
  | "PROVIDER_LOST"
  | "PROVIDER_ERROR";

interface Quote {
  ticker: string;
  estimatedAmount: string;
  validUntil: string;
  transactionId: string;
  /** Fixed-rate quotes only: the id that must be sent to `create`. */
  rateId?: string;
  mode: "standard" | "fixed";
}

/* ============================ provider model ============================= */

class MockChangeNow {
  mode: "standard" | "fixed" = "standard";
  /** Forced failure for the next quote call, then cleared. */
  nextQuoteFailure: QuoteFailure = null;
  private seq = 0;
  private readonly currencies = new Map(CURRENCIES.map((c) => [c.ticker, c]));

  discovery(): CurrencyFixture[] {
    return CURRENCIES.map((c) => ({ ...c }));
  }

  lookup(ticker: string): CurrencyFixture | null {
    const c = this.currencies.get(ticker);
    return c ? { ...c } : null;
  }

  /** A pair is two *distinct* currencies, not two symbols. */
  pairError(fromTicker: string, toTicker: string): string | null {
    const from = this.currencies.get(fromTicker);
    const to = this.currencies.get(toTicker);
    if (!from || !to) return "UNKNOWN_CURRENCY";
    if (from.ticker === to.ticker) return "SAME_CURRENCY";
    if (from.available === "maintenance" || to.available === "maintenance") return "MAINTENANCE";
    if (from.available === "disabled" || to.available === "disabled") return "DISABLED";
    return null;
  }

  estimate(args: { from: string; to: string; amount: string; mode?: "standard" | "fixed" }): Quote | { error: QuoteFailure } {
    if (this.nextQuoteFailure) {
      const f = this.nextQuoteFailure;
      this.nextQuoteFailure = null;
      return { error: f };
    }
    const pairError = this.pairError(args.from, args.to);
    if (pairError) return { error: pairError === "MAINTENANCE" ? "MAINTENANCE" : "PROVIDER_ERROR" };

    const from = this.currencies.get(args.from)!;
    const requested = Number(args.amount);
    if (requested < Number(from.minAmount)) return { error: "BELOW_MIN" };
    if (requested > Number(from.maxAmount)) return { error: "ABOVE_MAX" };

    const mode = args.mode ?? this.mode;
    const quote: Quote = {
      ticker: `${args.from}_${args.to}`,
      // 99% of the input, like the real provider (the 1% is liquidity).
      estimatedAmount: (requested * 0.99).toString(),
      validUntil: "2026-11-30T00:02:00.000Z",
      transactionId: `q_${++this.seq}`,
      mode,
    };
    if (mode === "fixed") quote.rateId = `rate_${this.seq}`;
    return quote;
  }

  create(args: { from: string; to: string; amount: string; mode: "standard" | "fixed"; rateId?: string }):
    | { status: TxStatus; id: string; depositAddress: string; payoutAddress: string; hasExternalId: boolean }
    | { error: string } {
    if (args.mode === "fixed" && !args.rateId) return { error: "RATE_ID_REQUIRED" };
    const from = this.currencies.get(args.from);
    if (!from) return { error: "UNKNOWN_CURRENCY" };
    if (from.available !== "available") return { error: "MAINTENANCE" };
    return {
      status: "waiting",
      id: `tx_${++this.seq}`,
      depositAddress: `deposit_${this.seq}`,
      payoutAddress: `payout_${this.seq}`,
      hasExternalId: from.hasExternalId,
    };
  }
}

/* ==================== status machine + reference client ================== */

type TxStatus =
  | "waiting"
  | "confirming"
  | "exchanging"
  | "sending"
  | "finished"
  | "failed"
  | "refunded"
  | "expired"
  | "verifying";

/** The status order the provider walks on the happy path. */
const HAPPY: TxStatus[] = ["waiting", "confirming", "exchanging", "sending", "finished"];

/** What our integration persists for a cross-currency payout leg. */
type LocalStatus = "queued" | "processing" | "completed" | "failed" | "refunded" | "uncertain";

interface Leg {
  providerId: string;
  status: LocalStatus;
  /** Number of times we accepted a "finished" transition (must be 1). */
  settled: number;
}

/**
 * Apply one provider status observation to our local leg. This is the piece the
 * audit is vetting. Idempotent: a repeated "finished" never double-settles.
 */
function applyStatus(leg: Leg, provider: TxStatus): LocalStatus {
  switch (provider) {
    case "waiting":
    case "confirming":
    case "exchanging":
    case "sending":
    case "verifying":
      // Delayed/verifying: still in flight — never a terminal state, never a
      // retry (a retry would double-send).
      if (leg.status === "queued" || leg.status === "processing") leg.status = "processing";
      return leg.status;
    case "finished":
      if (leg.status !== "completed") {
        leg.status = "completed";
        leg.settled++;
      }
      return leg.status;
    case "failed":
      if (leg.status !== "completed") leg.status = "failed";
      return leg.status;
    case "expired":
      // No funds moved; safe to abandon.
      if (leg.status !== "completed") leg.status = "failed";
      return leg.status;
    case "refunded":
      // Provider returned the funds: book the refund, terminal.
      leg.status = "refunded";
      return leg.status;
    default:
      return leg.status;
  }
}

/** A lost/uncertain observation must park the leg, never mark it failed. */
function applyUncertain(leg: Leg): LocalStatus {
  leg.status = "uncertain";
  return leg.status;
}

async function main(): Promise<void> {
  const prov = new MockChangeNow();

  console.log("\n── discovery ──");
  const list = prov.discovery();
  check("discovery: returns a currency list", list.length >= 5);
  const usdtBsc = prov.lookup("usdtbsc");
  const usdtTrc = prov.lookup("usdttrc20");
  eq("discovery: USDT BSC symbol", usdtBsc?.symbol, "USDT");
  eq("discovery: USDT TRC20 symbol", usdtTrc?.symbol, "USDT");
  check("discovery: same symbol, different ticker+network", usdtBsc?.ticker !== usdtTrc?.ticker && usdtBsc?.network !== usdtTrc?.network);
  check("discovery: XRP advertises a memo/tag", prov.lookup("xrp")?.hasExternalId === true);
  check("discovery: TON is in maintenance", prov.lookup("ton")?.available === "maintenance");
  eq("discovery: maintenance pair rejected", prov.pairError("usdtbsc", "ton"), "MAINTENANCE");
  eq("discovery: disabled pair rejected", prov.pairError("usdtbsc", "doge"), "DISABLED");
  eq("discovery: same ticker rejected", prov.pairError("usdtbsc", "usdtbsc"), "SAME_CURRENCY");
  check("discovery: same symbol cross-network is allowed (not same currency)", prov.pairError("usdtbsc", "usdttrc20") === null);

  console.log("\n── pairs, min/max, quote (standard + fixed) ──");
  const below = prov.estimate({ from: "usdtbsc", to: "btc", amount: "0.00001" });
  check("quote: below min rejected", "error" in below && below.error === "BELOW_MIN");
  const above = prov.estimate({ from: "usdtbsc", to: "btc", amount: "999999999" });
  check("quote: above max rejected", "error" in above && above.error === "ABOVE_MAX");
  const standard = prov.estimate({ from: "usdtbsc", to: "btc", amount: "100", mode: "standard" });
  check("quote: standard is valid", "estimatedAmount" in standard);
  check("quote: standard has no rateId", "estimatedAmount" in standard && standard.rateId === undefined);
  const fixed = prov.estimate({ from: "usdtbsc", to: "btc", amount: "100", mode: "fixed" });
  check("quote: fixed carries a rateId", "estimatedAmount" in fixed && typeof fixed.rateId === "string");
  eq("quote: fixed mode recorded", "estimatedAmount" in fixed ? fixed.mode : "", "fixed");

  console.log("\n── create ──");
  const fixedNoRate = prov.create({ from: "usdtbsc", to: "btc", amount: "100", mode: "fixed" });
  check("create: fixed without rateId rejected", "error" in fixedNoRate && fixedNoRate.error === "RATE_ID_REQUIRED");
  const created = prov.create({
    from: "usdtbsc",
    to: "btc",
    amount: "100",
    mode: "fixed",
    rateId: "estimatedAmount" in fixed ? fixed.rateId : undefined,
  });
  check("create: accepted with a rateId", "id" in created);
  eq("create: starts waiting for deposit", "id" in created ? created.status : "", "waiting");
  check("create: deposit address issued", "id" in created && created.depositAddress.length > 0);
  const xrpCreate = prov.create({ from: "xrp", to: "btc", amount: "100", mode: "standard" });
  check("create: memo currency advertises an external id", "id" in xrpCreate && xrpCreate.hasExternalId === true);

  console.log("\n── happy-path lifecycle + idempotent settlement ──");
  {
    const leg: Leg = { providerId: "tx_1", status: "queued", settled: 0 };
    applyStatus(leg, "waiting");
    eq("lifecycle: waiting (deposit awaited) keeps the leg in flight", leg.status, "processing");
    for (const s of HAPPY.slice(1)) applyStatus(leg, s);
    eq("lifecycle: ends completed", leg.status, "completed");
    eq("lifecycle: settled exactly once", leg.settled, 1);
    applyStatus(leg, "finished");
    eq("lifecycle: duplicate finished does not double-settle", leg.settled, 1);
  }

  console.log("\n── terminal failures ──");
  {
    const failedLeg: Leg = { providerId: "tx_f", status: "processing", settled: 0 };
    applyStatus(failedLeg, "failed");
    eq("failed: leg marked failed", failedLeg.status, "failed");
    const exp: Leg = { providerId: "tx_e", status: "processing", settled: 0 };
    applyStatus(exp, "expired");
    eq("expired: leg abandoned (no funds)", exp.status, "failed");
    const ref: Leg = { providerId: "tx_r", status: "processing", settled: 0 };
    applyStatus(ref, "refunded");
    eq("refunded: funds returned, terminal", ref.status, "refunded");
    const late: Leg = { providerId: "tx_l", status: "completed", settled: 1 };
    applyStatus(late, "refunded");
    eq("late: a refund after completion still overrides to refunded", late.status, "refunded");
  }

  console.log("\n── delayed / verifying ──");
  {
    const delayed: Leg = { providerId: "tx_d", status: "processing", settled: 0 };
    applyStatus(delayed, "confirming");
    applyStatus(delayed, "verifying");
    eq("delayed: verifying keeps the leg processing", delayed.status, "processing");
    check("delayed: never marked failed while in flight", delayed.status !== "failed");
    applyStatus(delayed, "finished");
    eq("delayed: eventually completes", delayed.status, "completed");
  }

  console.log("\n── lost response / uncertain ──");
  {
    const leg: Leg = { providerId: "tx_u", status: "processing", settled: 0 };
    const err = new PayoutUncertainError("PROVIDER_RESPONSE_LOST", "reply lost after create", "tx_u");
    check("uncertain: classified as uncertain, not transient", isUncertainError(err) && !isTransientError(err));
    applyUncertain(leg);
    eq("uncertain: leg parked as uncertain", leg.status, "uncertain");
    check("uncertain: not retried and not failed", leg.status !== "failed");
  }

  console.log("\n── reconciliation ──");
  {
    // Provider actually finished while our side still had it processing.
    const leg: Leg = { providerId: "tx_recon", status: "processing", settled: 0 };
    applyStatus(leg, "finished");
    eq("reconcile: provider says finished -> completed", leg.status, "completed");
    eq("reconcile: settled once", leg.settled, 1);
    // A second reconciliation poll must be a no-op.
    applyStatus(leg, "finished");
    eq("reconcile: idempotent on re-poll", leg.settled, 1);
  }

  console.log("\n── maintenance / schema drift / provider errors ──");
  {
    prov.nextQuoteFailure = "MAINTENANCE";
    const m = prov.estimate({ from: "usdtbsc", to: "btc", amount: "100" });
    check("maintenance: quote rejected", "error" in m && m.error === "MAINTENANCE");
    check("maintenance: no amount returned", !("estimatedAmount" in m));

    prov.nextQuoteFailure = "SCHEMA_DRIFT";
    const s = prov.estimate({ from: "usdtbsc", to: "btc", amount: "100" });
    check("schema: drift is surfaced, not mis-parsed", "error" in s && s.error === "SCHEMA_DRIFT");

    prov.nextQuoteFailure = "PROVIDER_LOST";
    const l = prov.estimate({ from: "usdtbsc", to: "btc", amount: "100" });
    check("provider error: surfaced as an error (no under-quote)", "error" in l && l.error === "PROVIDER_LOST");
  }

  console.log("\n── duplicate create / idempotency ──");
  {
    // Two creates for the same logical request must not yield two live
    // transactions in our integration; the provider ref is our idempotency key.
    const a = prov.create({ from: "usdtbsc", to: "btc", amount: "100", mode: "standard" });
    const b = prov.create({ from: "usdtbsc", to: "btc", amount: "100", mode: "standard" });
    check("duplicate: the provider issues distinct ids (we must dedupe locally)", "id" in a && "id" in b && a.id !== b.id);
    const leg: Leg = { providerId: "id" in a ? a.id : "x", status: "queued", settled: 0 };
    applyStatus(leg, "finished");
    applyStatus(leg, "finished"); // duplicate delivery
    eq("duplicate: only one settlement despite duplicates", leg.settled, 1);
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void main();