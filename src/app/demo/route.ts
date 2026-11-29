// GET /demo — a shareable, always-live checkout for a nominal $0.10 invoice.
//
// Opens the standard hosted checkout so anyone (a prospect, a tester) can walk
// the real payment flow without an API key. The invoice belongs to an internal
// demo merchant; a fresh one is only minted when the previous one has expired,
// so repeated visits reuse the same live address instead of flooding the DB.
//
// Gas is waived for the demo so the total reads exactly $0.10 (a real invoice
// would add live network gas on top). See src/lib/demo.ts.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createPayment, baseUrlFrom } from "@/lib/payments";
import {
  DEMO_AMOUNT_USD,
  DEMO_BASE_18,
  DEMO_MERCHANT_EMAIL,
} from "@/lib/demo";

export const dynamic = "force-dynamic";

async function demoMerchantId(): Promise<string> {
  const existing = await prisma.merchant.findUnique({
    where: { email: DEMO_MERCHANT_EMAIL },
    select: { id: true },
  });
  if (existing) return existing.id;

  // A deliberately un-loginnable hash: it is neither bcrypt (`$2…`) nor a valid
  // `pbkdf2$…` record, so verifyPassword always rejects. The account exists only
  // to own demo invoices.
  const created = await prisma.merchant.create({
    data: {
      email: DEMO_MERCHANT_EMAIL,
      passwordHash: "!demo-account-no-login",
      name: "IgnisPayments Demo",
      emailVerified: true,
    },
    select: { id: true },
  });
  return created.id;
}

export async function GET(req: Request) {
  const merchantId = await demoMerchantId();

  // Reuse a live, gas-waived demo invoice (amount == base price) so the link is
  // stable for up to an hour. A coin switch changes `amount`, so a switched
  // invoice is not reused — a fresh $0.10 one is minted instead.
  const live = await prisma.payment.findFirst({
    where: {
      merchantId,
      baseAmount: DEMO_BASE_18,
      amount: DEMO_BASE_18,
      currencyId: "USDT.BEP20",
      status: "waiting",
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });

  const id =
    live?.id ??
    (
      await createPayment({
        merchantId,
        amount: DEMO_AMOUNT_USD,
        currency: "USDT.BEP20",
        gasUsd: 0,
      })
    ).payment.id;

  return NextResponse.redirect(`${baseUrlFrom(req)}/pay/${id}`, 302);
}