import { PrismaClient } from "@prisma/client";

// Wipes every row from the connected database (schema is left intact).
// Use to clear dev/test data — e.g. before going live on a fresh database.
//   npm run db:reset
//
// It refuses to run against a non-local database unless CONFIRM=yes is set,
// so it can never silently nuke production.

const prisma = new PrismaClient();

const LOCAL_HINTS = ["file:", "localhost", "127.0.0.1", "::1"];

function looksLocal(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return LOCAL_HINTS.some((h) => url.includes(h));
}

async function main() {
  const url = process.env.DATABASE_URL ?? "(unset)";
  const host = url.replace(/:\/\/[^@]*@/, "://***@").replace(/\?.*$/, "");
  console.log(`Target database: ${host}`);

  if (!looksLocal() && process.env.CONFIRM !== "yes") {
    console.error(
      "\n✗ This looks like a NON-local database. Refusing to wipe it.\n" +
        "  If you really mean it, re-run with CONFIRM=yes.\n",
    );
    process.exit(1);
  }

  const before = {
    webhookDeliveries: await prisma.webhookDelivery.count(),
    sweeps: await prisma.sweep.count(),
    sweepDestinations: await prisma.sweepDestination.count(),
    apiKeys: await prisma.apiKey.count(),
    payments: await prisma.payment.count(),
    counters: await prisma.counter.count(),
    merchants: await prisma.merchant.count(),
  };
  console.log("Before:", before);

  // Children first, then parents. (Merchant cascades, but we are explicit.)
  const [
    hookRes,
    sweepRes,
    destRes,
    keyRes,
    payRes,
    counterRes,
    merchantRes,
  ] = await prisma.$transaction([
    prisma.webhookDelivery.deleteMany(),
    prisma.sweep.deleteMany(),
    prisma.sweepDestination.deleteMany(),
    prisma.apiKey.deleteMany(),
    prisma.payment.deleteMany(),
    prisma.counter.deleteMany(),
    prisma.merchant.deleteMany(),
  ]);

  console.log("\nDeleted:", {
    webhookDeliveries: hookRes.count,
    sweeps: sweepRes.count,
    sweepDestinations: destRes.count,
    apiKeys: keyRes.count,
    payments: payRes.count,
    counters: counterRes.count,
    merchants: merchantRes.count,
  });

  const after = {
    merchants: await prisma.merchant.count(),
    payments: await prisma.payment.count(),
    sweeps: await prisma.sweep.count(),
    webhookDeliveries: await prisma.webhookDelivery.count(),
  };
  console.log("After:", after);
  console.log("\n✓ Database is now empty (schema intact).");
}

main()
  .catch((e) => {
    console.error("✗ Reset failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());