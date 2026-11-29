// End-to-end test for merchant webhooks (IPN).
//
//   npx tsx scripts/webhook-test.ts
//
// Spins up a local HTTP receiver, creates a throwaway payment whose
// callback_url points at it, and drives the webhook engine directly
// (enqueue -> attempt -> retry). Verifies the HMAC signature logic too.
// All rows it creates are deleted afterwards.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHmac } from "node:crypto";

import { prisma } from "../src/lib/db";
import {
  attemptDelivery,
  ensureWebhookSecret,
  enqueueWebhook,
  processDueDeliveries,
  sendTestWebhook,
  signPayload,
  verifySignature,
} from "../src/lib/webhooks";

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

type Seen = {
  body: string;
  signature: string | null;
  event: string | null;
  deliveryId: string | null;
};

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
  // Receiver mode: "ok" always 200, "fail-once" 500 on the first request.
  let mode: "ok" | "fail-once" = "ok";
  let calls = 0;
  const seen: Seen[] = [];

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    calls++;
    const body = await readBody(req);
    seen.push({
      body,
      signature: req.headers["x-ignispayments-signature"] as string ?? null,
      event: req.headers["x-ignispayments-event"] as string ?? null,
      deliveryId: req.headers["x-ignispayments-delivery"] as string ?? null,
    });
    const fail = mode === "fail-once" && calls === 1;
    res.writeHead(fail ? 500 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify({ received: !fail }));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const hookUrl = `http://127.0.0.1:${port}/hook`;
  console.log(`Receiver listening on ${hookUrl}\n`);

  const merchant = await prisma.merchant.upsert({
    where: { email: "webhook-test@ignispayments.local" },
    update: {},
    create: { email: "webhook-test@ignispayments.local", passwordHash: "not-a-real-hash" },
  });
  await prisma.payment.deleteMany({ where: { orderId: { startsWith: "WEBHOOK_TEST_" } } });
  await prisma.webhookDelivery.deleteMany({ where: { merchantId: merchant.id } });

  const secret = await ensureWebhookSecret(merchant.id);
  check("secret has whsec_ prefix", secret.startsWith("whsec_"), secret.slice(0, 10));

  const payment = await prisma.payment.create({
    data: {
      merchantId: merchant.id,
      orderId: "WEBHOOK_TEST_1",
      currencyId: "USDT.TRC20",
      symbol: "USDT",
      network: "TRC20",
      decimals: 6,
      amount: "49.99",
      address: "TTestAddress000000000000000000000000",
      derivationIndex: -9100,
      status: "finished",
      amountReceived: "49.99",
      txid: "0xabc",
      confirmations: 19,
      callbackUrl: hookUrl,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });

  // ---- Case 1: happy path -------------------------------------------------
  console.log("\nCase 1 — successful delivery");
  const id1 = await enqueueWebhook(payment, "payment.finished");
  check("enqueue returns a delivery id", !!id1, String(id1));
  if (!id1) throw new Error("no delivery id");
  const d1 = await attemptDelivery(id1);
  check("status = success", d1.status === "success", d1.status);
  check("attempts = 1", d1.attempts === 1, String(d1.attempts));
  check("responseStatus = 200", d1.responseStatus === 200, String(d1.responseStatus));

  const s1 = seen.at(-1)!;
  check("receiver got the POST", !!s1);
  check("X-IgnisPayments-Event header", s1.event === "payment.finished", String(s1.event));
  check("X-IgnisPayments-Delivery header matches", s1.deliveryId === id1, String(s1.deliveryId));
  check(
    "signature verifies against the secret",
    !!s1.signature && verifySignature(secret, s1.body, s1.signature),
    String(s1.signature),
  );
  check("tampered body fails verification", !verifySignature(secret, s1.body + " ", s1.signature!));
  const payload1 = JSON.parse(s1.body);
  check("payload has expected fields", payload1.payment_id === payment.id && payload1.status === "finished");

  // ---- Case 2: retry after a 5xx -----------------------------------------
  console.log("\nCase 2 — 5xx then retry succeeds");
  mode = "fail-once";
  calls = 0;
  const id2 = await enqueueWebhook(payment, "payment.confirming");
  const r1 = await attemptDelivery(id2!);
  check("first attempt stays pending", r1.status === "pending" && r1.attempts === 1, `${r1.status}/${r1.attempts}`);
  check("first attempt recorded HTTP 500", r1.responseStatus === 500, String(r1.responseStatus));
  check("nextAttemptAt scheduled in the future", r1.nextAttemptAt.getTime() > Date.now(), r1.nextAttemptAt.toISOString());

  // Fast-forward the backoff so the retry processor picks it up.
  await prisma.webhookDelivery.update({
    where: { id: id2! },
    data: { nextAttemptAt: new Date(Date.now() - 1000) },
  });
  const retried = await processDueDeliveries();
  check("processDueDeliveries attempted the row", retried.attempted >= 1, JSON.stringify(retried));
  const r2 = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: id2! } });
  check("second attempt succeeds", r2.status === "success" && r2.attempts === 2, `${r2.status}/${r2.attempts}`);

  // ---- Case 3: no callback_url -> no delivery ----------------------------
  console.log("\nCase 3 — payment without callback_url");
  const plain = await prisma.payment.findFirstOrThrow({ where: { merchantId: merchant.id } });
  await prisma.payment.update({ where: { id: plain.id }, data: { callbackUrl: null } });
  const plain2 = await prisma.payment.findUniqueOrThrow({ where: { id: plain.id } });
  const none = await enqueueWebhook(plain2, "payment.finished");
  check("enqueue is a no-op without callback_url", none === null, String(none));

  // ---- Case 4: dashboard test event --------------------------------------
  console.log("\nCase 4 — dashboard test webhook");
  mode = "ok";
  calls = 0;
  const test = await sendTestWebhook(merchant.id, hookUrl);
  check("test webhook delivered", test.status === "success", test.status);
  const last = JSON.parse(seen.at(-1)!.body);
  check("test payload marked as test", last.test === true && last.event === "payment.test");
  check(
    "test signature verifies",
    verifySignature(secret, seen.at(-1)!.body, seen.at(-1)!.signature!),
  );

  // ---- Case 5: signature primitives --------------------------------------
  console.log("\nCase 5 — signature primitives");
  const body = '{"hello":"world"}';
  const sig = signPayload(secret, body);
  const manual = createHmac("sha256", secret).update(body).digest("hex");
  check("signPayload matches node crypto", sig === manual);
  check("verifySignature accepts sha256= prefix", verifySignature(secret, body, `sha256=${sig}`));
  check("verifySignature rejects a wrong secret", !verifySignature("whsec_wrong", body, sig));

  // ---- cleanup -----------------------------------------------------------
  await prisma.payment.deleteMany({ where: { orderId: { startsWith: "WEBHOOK_TEST_" } } });
  await prisma.webhookDelivery.deleteMany({ where: { merchantId: merchant.id } });
  server.close();

  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.payment.deleteMany({ where: { orderId: { startsWith: "WEBHOOK_TEST_" } } }).catch(() => {});
  process.exit(1);
});
