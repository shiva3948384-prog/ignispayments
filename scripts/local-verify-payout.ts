// LOCAL VERIFICATION ONLY — uses the isolated .e2e/e2e.db.
//
//   npx tsx scripts/e2e-seed.ts
//   npx tsx scripts/local-verify-payout.ts
//
// Proves, without a provider key or any funds:
//   * the new Withdrawal columns exist in the baseline schema;
//   * a cross-asset request is refused in safe mode;
//   * it is refused when the provider key is missing;
//   * pending/processing rows stay reserved in the merchant ledger;
//   * a failed row releases the reservation.

import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbUrl = `file:${path.join(root, ".e2e", "e2e.db").replace(/\\/g, "/")}`;

process.env.DATABASE_URL = dbUrl;
process.env.AUTO_PAYOUT_ENABLED = "false";
delete process.env.CHANGENOW_API_KEY;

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
  const { prisma } = await import("../src/lib/db");
  const { payWithdrawalNow } = await import("../src/lib/payout");
  const { getMerchantSettlement } = await import("../src/lib/settlement");

  const merchantId = "e2e_merchant_1";
  const before = await getMerchantSettlement(merchantId);
  check("synthetic merchant has a balance", Number(before.available) > 10, before.available);

  const w = await prisma.withdrawal.create({
    data: {
      merchantId,
      amount: "10",
      address: "rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh",
      currencyId: "xrp.xrp",
      network: "xrp",
      provider: "changenow",
      status: "pending",
      note: "local verification only",
    },
  });
  check("cross-asset row is stored", w.currencyId === "xrp.xrp" && w.network === "xrp");
  check("provider ref starts empty", w.providerRef === null);

  const reserved = await getMerchantSettlement(merchantId);
  check(
    "pending cross-asset row is reserved",
    Number((Number(before.available) - Number(reserved.available)).toFixed(6)) === 10,
    `${before.available} -> ${reserved.available}`,
  );

  const safe = await payWithdrawalNow(w.id);
  check("safe mode refuses to move funds", safe.paid === false);
  check(
    "safe-mode reason is explicit",
    String(safe.reason).includes("disabled in safe mode"),
    safe.reason,
  );
  check("no provider order was created", (await prisma.withdrawal.findUnique({ where: { id: w.id } }))?.providerRef === null);

  process.env.AUTO_PAYOUT_ENABLED = "true";
  const noKey = await payWithdrawalNow(w.id);
  check("missing key refuses to move funds", noKey.paid === false);
  check(
    "missing-key reason is explicit",
    String(noKey.reason).includes("not configured"),
    noKey.reason,
  );
  check("still no provider order", (await prisma.withdrawal.findUnique({ where: { id: w.id } }))?.providerRef === null);

  await prisma.withdrawal.update({ where: { id: w.id }, data: { status: "processing" } });
  const inFlight = await getMerchantSettlement(merchantId);
  check(
    "processing row stays reserved",
    Number((Number(before.available) - Number(inFlight.available)).toFixed(6)) === 10,
    `${before.available} -> ${inFlight.available}`,
  );

  await prisma.withdrawal.update({ where: { id: w.id }, data: { status: "failed" } });
  const released = await getMerchantSettlement(merchantId);
  check(
    "failed row releases the reservation",
    Number(released.available) === Number(before.available),
    `${before.available} -> ${released.available}`,
  );

  await prisma.withdrawal.delete({ where: { id: w.id } });
  await prisma.$disconnect();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
