// LOCAL VERIFICATION ONLY — isolated .e2e DB + a loopback mock provider.
//
//   npx tsx scripts/e2e-seed.ts
//   npx tsx scripts/local-verify-payin.ts
//
// Exercises the full cross-chain pay-in backend without any real provider or
// funds: quote -> create order -> poll finished -> credit the merchant ledger.
// It also checks that a short settlement is rejected as underpaid.

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbUrl = `file:${path.join(root, ".e2e", "e2e.db").replace(/\\/g, "/")}`;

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

async function main(): Promise<void> {
  // A loopback ChangeNOW-compatible provider. No network, no key.
  let mode: "finished" | "underpaid" = "finished";
  let createCount = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const json = (body: unknown) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname.endsWith("/exchange/min-amount")) {
      return json({ minAmount: 0.01 });
    }
    if (url.pathname.endsWith("/exchange/estimated-amount")) {
      const from = Number(url.searchParams.get("fromAmount") ?? "0");
      return json({
        fromAmount: from,
        toAmount: from * 100,
        depositFee: 0,
        withdrawalFee: 0,
        validUntil: new Date(Date.now() + 30 * 60_000).toISOString(),
      });
    }
    if (url.pathname.endsWith("/exchange")) {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        createCount++;
        json({
          id: `mock-order-${createCount}`,
          payinAddress: "rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh",
          payinExtraId: "12345",
          payoutAddress: body.address,
          amount: body.fromAmount,
          toAmount: "10.01",
          status: "waiting",
          validUntil: new Date(Date.now() + 30 * 60_000).toISOString(),
        });
      });
      return;
    }
    if (url.pathname.endsWith("/exchange/by-id")) {
      return json({
        id: url.searchParams.get("id"),
        status: "finished",
        toAmount: mode === "finished" ? "10.01" : "9.00",
        payoutHash: "0xmockpayout",
        payinHash: "0xmockpayin",
      });
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;

  process.env.DATABASE_URL = dbUrl;
  process.env.CHANGENOW_API_KEY = "local-mock-key";
  process.env.CHANGENOW_BASE_URL = `http://127.0.0.1:${port}/v2`;
  process.env.AUTO_PAYOUT_ENABLED = "true";
  process.env.WALLET_MNEMONIC =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  delete process.env.CHANGENOW_LINK_ID;

  const { prisma } = await import("../src/lib/db");
  const { createPayment } = await import("../src/lib/payments");
  const { getMerchantSettlement } = await import("../src/lib/settlement");
  const { syncPayinPayment } = await import("../src/lib/payin/poll");

  const merchantId = "e2e_merchant_1";
  const orderId = `LOCAL-PAYIN-${Date.now()}`;

  try {
    const before = await getMerchantSettlement(merchantId);
    check("merchant has a starting balance", Number(before.available) > 0, before.available);

    const created = await createPayment({
      merchantId,
      amount: "10",
      currency: "XRP",
      orderId,
      description: "local cross-chain verification",
    });
    const p = created.payment;
    check("payment row created", Boolean(p.id));
    check("provider is recorded", p.provider === "changenow");
    check("provider order id recorded", p.providerRef === "mock-order-1", p.providerRef ?? "");
    check("payin asset is XRP", p.payinCurrencyId === "xrp.xrp", p.payinCurrencyId ?? "");
    check("payin address is shown", p.payinAddress?.startsWith("r") ?? false, p.payinAddress ?? "");
    check(
      "internal address is unique and separate from the provider address",
      p.address.startsWith("xchain:") && p.address !== p.payinAddress,
      p.address,
    );
    check("payin memo/tag is stored", p.payinExtraId === "12345", p.payinExtraId ?? "");
    check("payin amount is quoted", Number(p.payinAmount) > 0, p.payinAmount ?? "");
    check("accounting amount is USDT", p.currencyId === "USDT.BEP20" && p.symbol === "USDT");
    check("expected USDT is stored", Number(p.amount) >= 10, p.amount);

    const first = await syncPayinPayment(p, { force: true });
    check("finished provider order settles", first.payment.status === "finished", first.payment.status);
    check("actual USDT is credited", first.payment.amountReceived === "10.01", first.payment.amountReceived);
    check("payout hash is stored", first.payment.txid === "0xmockpayout", first.payment.txid ?? "");
    check("settledAt is set", first.payment.settledAt != null);

    const after = await getMerchantSettlement(merchantId);
    const delta = Number(after.available) - Number(before.available);
    check("merchant ledger grew by the actual USDT", Math.abs(delta - 10.01) < 0.02, String(delta));

    // A short settlement must not be credited.
    mode = "underpaid";
    const orderId2 = `LOCAL-PAYIN-SHORT-${Date.now()}`;
    const created2 = await createPayment({
      merchantId,
      amount: "10",
      currency: "XRP",
      orderId: orderId2,
      description: "local underpayment verification",
    });
    check(
      "provider address reuse is accepted",
      created2.payment.payinAddress === p.payinAddress,
      created2.payment.payinAddress ?? "",
    );
    const second = await syncPayinPayment(created2.payment, { force: true });
    check("short settlement is underpaid", second.payment.status === "underpaid", second.payment.status);
    check("short settlement is not credited", second.payment.settledAt == null);

    const afterShort = await getMerchantSettlement(merchantId);
    check(
      "underpaid invoice does not change the balance",
      Math.abs(Number(afterShort.available) - Number(after.available)) < 0.01,
    );

    await prisma.payment.deleteMany({ where: { orderId: { in: [orderId, orderId2] } } });
  } finally {
    await prisma.$disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
