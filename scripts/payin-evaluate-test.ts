// Cross-chain pay-in evaluation + asset resolution tests (offline).
//
//   npx tsx scripts/payin-evaluate-test.ts

import { ApiError } from "../src/lib/api-auth";
import { evaluatePayin } from "../src/lib/payin/poll";
import { resolvePayinAsset, usdTo18 } from "../src/lib/payin/service";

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

const NOW = new Date("2026-12-02T12:00:00.000Z");

function payment(over: Record<string, unknown> = {}) {
  return {
    status: "waiting",
    amount: "10",
    amountReceived: "0",
    toleranceAmount: "0",
    txid: null,
    settledAt: null,
    ...over,
  } as Parameters<typeof evaluatePayin>[0]["payment"];
}

function provider(status: string, toAmount?: string, txHash?: string) {
  return { id: "x", status: status as never, toAmount, txHash, raw: {} };
}

async function main(): Promise<void> {
  console.log("cross-chain pay-in evaluation");

  /* --------------------------- asset resolution ----------------------- */
  eq("native USDT.BEP20 stays native", resolvePayinAsset("USDT.BEP20"), null);
  eq("native USDT + BEP20 stays native", resolvePayinAsset("USDT", "BEP20"), null);
  eq("native BTC stays native", resolvePayinAsset("BTC"), null);

  const xrp = resolvePayinAsset("XRP");
  eq("XRP resolves to the catalogue", xrp?.id, "xrp.xrp");
  eq("XRP ticker", xrp?.ticker, "xrp");
  eq("XRP network", xrp?.network, "xrp");
  const xrpExact = resolvePayinAsset("xrp.xrp");
  eq("xrp.xrp resolves exactly", xrpExact?.id, "xrp.xrp");

  let unknown = "";
  try {
    resolvePayinAsset("not-a-real-ticker");
  } catch (err) {
    unknown = err instanceof ApiError ? err.code : "NOT_API_ERROR";
  }
  eq("unknown asset is a clear 400", unknown, "UNKNOWN_CURRENCY");

  eq("usdTo18 keeps 18-dp precision", usdTo18("10.00"), "10.000000000000000000");
  eq("usdTo18 handles cents", usdTo18("0.10"), "0.100000000000000000");

  /* ------------------------------ finished ---------------------------- */
  {
    const e = evaluatePayin({
      payment: payment(),
      provider: provider("finished", "10", "0xfinal"),
      now: NOW,
    });
    eq("exact finish", e.status, "finished");
    eq("exact finish amount", e.amountReceived, "10");
    eq("exact finish txid", e.txid, "0xfinal");
    eq("exact finish settles", e.settledAt?.toISOString(), NOW.toISOString());
    eq("exact finish changed", e.changed, true);
  }

  {
    const e = evaluatePayin({
      payment: payment(),
      provider: provider("finished", "9.99", "0x1"),
      now: NOW,
    });
    eq("short finish is underpaid", e.status, "underpaid");
    eq("underpaid is not settled", e.settledAt, null);
  }

  {
    const e = evaluatePayin({
      payment: payment({ toleranceAmount: "0.05" }),
      provider: provider("finished", "9.96", "0x1"),
      now: NOW,
    });
    eq("tolerance covers a small shortfall", e.status, "finished");
  }

  {
    const e = evaluatePayin({
      payment: payment(),
      provider: provider("finished", "10.02", "0x1"),
      now: NOW,
    });
    eq("overpayment is accepted and credited by actual", e.status, "finished");
    eq("overpayment keeps the actual amount", e.amountReceived, "10.02");
  }

  {
    const e = evaluatePayin({
      payment: payment(),
      provider: provider("finished", "0", "0x1"),
      now: NOW,
    });
    eq("zero output is underpaid", e.status, "underpaid");
  }

  {
    const e = evaluatePayin({
      payment: payment({ amountReceived: "0" }),
      provider: provider("finished", undefined, "0x1"),
      now: NOW,
    });
    eq("missing output is underpaid", e.status, "underpaid");
  }

  /* --------------------------- failure states ------------------------- */
  for (const s of ["failed", "refunded"]) {
    const e = evaluatePayin({ payment: payment(), provider: provider(s), now: NOW });
    eq(`${s} maps to failed`, e.status, "failed");
    eq(`${s} is not settled`, e.settledAt, null);
  }

  {
    const e = evaluatePayin({ payment: payment(), provider: provider("expired"), now: NOW });
    eq("expired maps to expired", e.status, "expired");
    eq("expired is not settled", e.settledAt, null);
  }

  for (const s of ["confirming", "exchanging", "sending", "verifying"]) {
    const e = evaluatePayin({ payment: payment(), provider: provider(s), now: NOW });
    eq(`${s} maps to confirming`, e.status, "confirming");
  }

  {
    const e = evaluatePayin({ payment: payment(), provider: provider("waiting"), now: NOW });
    eq("waiting stays waiting", e.status, "waiting");
    eq("waiting does not change", e.changed, false);
  }

  {
    const e = evaluatePayin({ payment: payment(), provider: provider("unknown"), now: NOW });
    eq("unknown status does not change the payment", e.status, "waiting");
    eq("unknown status is recorded", e.providerStatus, "unknown");
  }

  /* --------------------------- idempotence ---------------------------- */
  {
    const e = evaluatePayin({
      payment: payment({
        status: "finished",
        amountReceived: "10",
        txid: "0xfinal",
        settledAt: NOW,
      }),
      provider: provider("finished", "10", "0xfinal"),
      now: NOW,
    });
    eq("replayed finish is unchanged", e.changed, false);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
