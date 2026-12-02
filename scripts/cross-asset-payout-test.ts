// Cross-asset withdrawal orchestration tests — offline, deterministic.
//
//   npx tsx scripts/cross-asset-payout-test.ts
//
// The ChangeNOW client and the hot-wallet transfer are fakes. These tests pin
// the safety properties that matter: no duplicate orders, no duplicate deposit
// after a lost response, and no payout when the quote/balance check fails.

import {
  isCrossAsset,
  payCrossAssetWithdrawal,
  type CrossAssetPayoutDeps,
  type CrossAssetWithdrawal,
} from "../src/lib/payout/crossAssetPayout";
import { PayoutError, type PayoutOrderStatus } from "../src/lib/payout/multiAssetPayout";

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
  check(label, Object.is(got, want), `got ${String(got)}, want ${String(want)}`);
}

const NOW = new Date("2026-12-02T10:00:00.000Z");
const HOT = "0x6a53866142B2D57fd5330BaB4294d7FACA1469ec";
const PAYIN = "0x1111111111111111111111111111111111111111";

function base(over: Partial<CrossAssetWithdrawal> = {}): CrossAssetWithdrawal {
  return {
    id: "w1",
    merchantId: "m1",
    amount: "100",
    address: "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
    currencyId: "btc.btc",
    network: "btc",
    provider: null,
    providerRef: null,
    payinAddress: null,
    payinAmount: null,
    quotedAmount: null,
    depositTxid: null,
    status: "pending",
    ...over,
  };
}

type Harness = {
  deps: CrossAssetPayoutDeps;
  row: CrossAssetWithdrawal;
  events: string[];
  updates: Array<Record<string, unknown>>;
  setStatus: (s: string, tx?: string, to?: string) => void;
  setQuoteError: (e: unknown) => void;
  setCreateError: (e: unknown) => void;
  setSendError: (e: unknown) => void;
  setNetError: (e: unknown) => void;
};

function harness(initial = base()): Harness {
  const row = { ...initial };
  const events: string[] = [];
  const updates: Array<Record<string, unknown>> = [];
  let statusReply: { status: string; txHash?: string; toAmount?: string } = {
    status: "waiting",
  };
  let quoteError: unknown = null;
  let createError: unknown = null;
  let sendError: unknown = null;
  let netError: unknown = null;

  const deps: CrossAssetPayoutDeps = {
    client: {
      async quote(args) {
        events.push(`quote:${args.fromAmount}`);
        if (quoteError) throw quoteError;
        return {
          provider: "changenow",
          fromCurrency: "usdt",
          fromNetwork: "bsc",
          toCurrency: args.target.currency,
          toNetwork: args.target.network,
          fromAmount: args.fromAmount,
          toAmount: "0.0012",
          minFromAmount: "1",
          validUntil: "2026-12-02T11:00:00.000Z",
          raw: {},
        };
      },
      async createOrder(args) {
        events.push(`create:${args.fromAmount}:${args.target.currency}/${args.target.network}`);
        if (createError) throw createError;
        return {
          provider: "changenow",
          id: "cn-1",
          payinAddress: PAYIN,
          payoutAddress: args.recipientAddress,
          fromCurrency: "usdt",
          fromNetwork: "bsc",
          toCurrency: args.target.currency,
          toNetwork: args.target.network,
          fromAmount: args.fromAmount,
          toAmount: "0.0012",
          status: "waiting",
          refundAddress: args.refundAddress,
          raw: {},
        };
      },
      async status(id) {
        events.push(`status:${id}`);
        return { id, status: statusReply.status as PayoutOrderStatus, toAmount: statusReply.toAmount, txHash: statusReply.txHash, raw: {} };
      },
    },
    async load(id) {
      events.push(`load:${id}`);
      return row.id === id ? { ...row } : null;
    },
    async update(id, patch) {
      events.push(`update:${id}:${String(patch.status ?? "")}`);
      updates.push(patch);
      Object.assign(row, patch);
    },
    async netAmount() {
      events.push("net");
      if (netError) throw netError;
      return "95";
    },
    async sendDeposit(address, amount) {
      events.push(`send:${address}:${amount}`);
      if (sendError) throw sendError;
      return "0xdeposit";
    },
    hotWalletAddress() {
      return HOT;
    },
    now: () => NOW,
  };

  return {
    deps,
    row,
    events,
    updates,
    setStatus(s, tx, to) {
      statusReply = { status: s, txHash: tx, toAmount: to };
    },
    setQuoteError(e) {
      quoteError = e;
    },
    setCreateError(e) {
      createError = e;
    },
    setSendError(e) {
      sendError = e;
    },
    setNetError(e) {
      netError = e;
    },
  };
}

async function main(): Promise<void> {
  console.log("cross-asset withdrawal orchestration");

  eq("USDT.BEP20 is not cross-asset", isCrossAsset({ currencyId: "USDT.BEP20" }), false);
  eq("BTC.BTC is cross-asset", isCrossAsset({ currencyId: "btc.btc" }), true);

  {
    const h = harness();
    const r = await payCrossAssetWithdrawal("missing", h.deps);
    eq("missing row fails", r.state, "failed");
    eq("missing row makes no provider calls", h.events.some((e) => e.startsWith("quote")), false);
  }

  {
    const h = harness(base({ currencyId: "USDT.BEP20", network: "BEP20" }));
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("USDT row is skipped", r.state, "skipped");
    eq("USDT row does not quote", h.events.includes("quote:95"), false);
    eq("USDT row does not send", h.events.some((e) => e.startsWith("send")), false);
  }

  {
    const h = harness(base({ status: "paid", depositTxid: "0xold", quotedAmount: "0.001" }));
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("already paid is idempotent", r.state, "paid");
    eq("already paid does not create", h.events.some((e) => e.startsWith("create")), false);
  }

  for (const status of ["rejected", "failed"]) {
    const h = harness(base({ status }));
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq(`${status} row is refused`, r.state, "failed");
    eq(`${status} row does not create`, h.events.some((e) => e.startsWith("create")), false);
  }

  {
    const h = harness(
      base({
        status: "processing",
        providerRef: "cn-9",
        quotedAmount: "0.0012",
      }),
    );
    h.setStatus("finished", "0xfinal", "0.0012");
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("finished order becomes paid", r.state, "paid");
    eq("finished order returns the tx hash", r.state === "paid" ? r.txHash : "", "0xfinal");
    eq("finished order updates status", h.row.status, "paid");
    eq("finished order stores the txid", h.row.txid, "0xfinal");
    eq("finished order never sends again", h.events.some((e) => e.startsWith("send")), false);
    eq("finished order never creates again", h.events.some((e) => e.startsWith("create")), false);
    eq("processedAt is set", h.row.processedAt?.toISOString(), NOW.toISOString());
  }

  for (const status of ["failed", "refunded", "expired"]) {
    const h = harness(base({ status: "processing", providerRef: "cn-9" }));
    h.setStatus(status);
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq(`provider ${status} marks the withdrawal failed`, r.state, "failed");
    eq(`provider ${status} persists failed`, h.row.status, "failed");
    eq(`provider ${status} does not send`, h.events.some((e) => e.startsWith("send")), false);
  }

  {
    const h = harness(base({ status: "processing", providerRef: "cn-9", quotedAmount: "0.0012" }));
    h.setStatus("confirming");
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("in-flight order is processing", r.state, "processing");
    eq("in-flight order keeps its ref", r.state === "processing" ? r.providerRef : "", "cn-9");
    eq("in-flight order does not send", h.events.some((e) => e.startsWith("send")), false);
  }

  {
    const h = harness(base({ status: "processing", providerRef: "cn-9" }));
    // status() is configured to throw by replacing the port.
    h.deps.client.status = async () => {
      throw new Error("ETIMEDOUT");
    };
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("status timeout stays processing", r.state, "processing");
    eq("status timeout does not create", h.events.some((e) => e.startsWith("create")), false);
  }

  {
    const h = harness();
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("happy path is processing", r.state, "processing");
    eq("happy path returns the ref", r.state === "processing" ? r.providerRef : "", "cn-1");
    eq("quote uses the net amount", h.events.includes("quote:95"), true);
    eq("create uses the net amount", h.events.includes("create:95:btc/btc"), true);
    eq(
      "create is followed by send to the payin address",
      h.events.includes(`send:${PAYIN}:95`),
      true,
    );
    eq("row stores the provider", h.row.provider, "changenow");
    eq("row stores the providerRef", h.row.providerRef, "cn-1");
    eq("row stores the payin address", h.row.payinAddress, PAYIN);
    eq("row stores the payin amount", h.row.payinAmount, "95");
    eq("row stores the quote", h.row.quotedAmount, "0.0012");
    eq("row stores the deposit txid", h.row.depositTxid, "0xdeposit");
    eq("row ends processing", h.row.status, "processing");
    const sending = h.updates.find((u) => u.status === "sending");
    eq("sending is persisted before the transfer", Boolean(sending), true);
    eq("sending has no deposit txid yet", sending?.depositTxid, undefined);
    check(
      "note tells the operator the exact deposit",
      String(sending?.note).includes("send exactly 95 USDT"),
      String(sending?.note),
    );
  }

  {
    const h = harness();
    h.setQuoteError(
      new PayoutError("PAYOUT_BELOW_MINIMUM", "below the 10 USDT minimum"),
    );
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("below-minimum quote fails", r.state, "failed");
    eq("below-minimum does not create", h.events.some((e) => e.startsWith("create")), false);
    eq("below-minimum does not send", h.events.some((e) => e.startsWith("send")), false);
    eq("below-minimum row is failed", h.row.status, "failed");
    check(
      "below-minimum note keeps the provider code",
      String(h.row.note).includes("PAYOUT_BELOW_MINIMUM"),
      String(h.row.note),
    );
  }

  {
    const h = harness();
    h.setCreateError(new PayoutError("PAYOUT_PROVIDER", "not_valid_address", 400));
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("create failure fails the row", r.state, "failed");
    eq("create failure does not send", h.events.some((e) => e.startsWith("send")), false);
    eq("create failure row is failed", h.row.status, "failed");
  }

  {
    const h = harness();
    h.setSendError(new Error("Hot wallet holds 0 USDT"));
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("deposit failure stays processing", r.state, "processing");
    eq("deposit failure keeps the order ref", h.row.providerRef, "cn-1");
    eq("deposit failure stores no txid", h.row.depositTxid, null);
    eq("deposit failure is not retried", h.events.filter((e) => e.startsWith("send")).length, 1);
    check(
      "deposit failure asks for operator review",
      String(h.row.note).includes("Operator review required"),
      String(h.row.note),
    );
  }

  {
    const h = harness(base({ depositTxid: "0xorphan" }));
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("orphan deposit is processing", r.state, "processing");
    eq("orphan deposit does not create", h.events.some((e) => e.startsWith("create")), false);
    eq("orphan deposit does not send again", h.events.some((e) => e.startsWith("send")), false);
  }

  {
    const h = harness();
    h.setNetError(new Error("balance unavailable"));
    const r = await payCrossAssetWithdrawal("w1", h.deps);
    eq("balance failure fails the row", r.state, "failed");
    eq("balance failure does not quote", h.events.some((e) => e.startsWith("quote")), false);
    eq("balance failure row is failed", h.row.status, "failed");
  }

  {
    // Two consecutive calls: the second must only reconcile, never create/send.
    const h = harness();
    await payCrossAssetWithdrawal("w1", h.deps);
    h.setStatus("waiting");
    h.events.length = 0;
    const second = await payCrossAssetWithdrawal("w1", h.deps);
    eq("second call is processing", second.state, "processing");
    eq("second call only reads status", h.events.join(","), "load:w1,status:cn-1");
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
