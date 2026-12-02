import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentMerchant } from "@/lib/session";
import { prisma } from "@/lib/db";
import { formatUnits, parseUnits } from "@/lib/units";
import {
  getMerchantSettlement,
  isBep20Address,
  isOverCommitted,
  settlementDecimals,
  splitWithdrawal,
} from "@/lib/settlement";
import { payWithdrawalNow } from "@/lib/payout";
import { CROSS_CHAIN_ASSETS } from "@/lib/swap/catalogue";
import { validatePayoutAddress } from "@/lib/payout/multiAssetPayout";

function serialize(w: {
  id: string;
  amount: string;
  address: string;
  currencyId: string;
  network: string;
  provider: string | null;
  providerRef: string | null;
  quotedAmount: string | null;
  status: string;
  txid: string | null;
  note: string | null;
  createdAt: Date;
  processedAt: Date | null;
}, bps: number) {
  const split = splitWithdrawal(w.amount, settlementDecimals(), bps);
  return {
    id: w.id,
    amount: w.amount,
    // Gateway commission, then what the merchant actually receives.
    fee: split.fee,
    net: split.net,
    address: w.address,
    currency_id: w.currencyId,
    network: w.network,
    provider: w.provider ? "cross-chain" : null,
    provider_ref: w.providerRef,
    quoted_amount: w.quotedAmount,
    status: w.status,
    txid: w.txid,
    note: w.note,
    created_at: w.createdAt.toISOString(),
    processed_at: w.processedAt?.toISOString() ?? null,
  };
}

// GET /api/dashboard/withdrawals -> balance + request history.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const [settlement, withdrawals] = await Promise.all([
    getMerchantSettlement(merchant.id),
    prisma.withdrawal.findMany({
      where: { merchantId: merchant.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return NextResponse.json({
    ...settlement,
    withdrawals: withdrawals.map((w) => serialize(w, settlement.commissionBps)),
  });
}

const CreateBody = z.object({
  amount: z.union([z.string(), z.number()]),
  address: z.string().min(1).max(200),
  /** Catalogue id (`ticker.network`); defaults to USDT.BEP20. */
  currencyId: z.string().min(1).max(80).optional(),
});

// POST /api/dashboard/withdrawals -> request a USDT-BEP20 payout.
export async function POST(req: NextRequest) {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  if (!merchant.emailVerified) {
    return NextResponse.json(
      { error: "Confirm your email before requesting a withdrawal." },
      { status: 403 },
    );
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = CreateBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Amount and address are required." },
      { status: 400 },
    );
  }

  const requested = (parsed.data.currencyId ?? "USDT.BEP20").trim();
  const isUsdt = requested.toUpperCase() === "USDT.BEP20";
  const asset = isUsdt
    ? null
    : CROSS_CHAIN_ASSETS.find((a) => a.id.toLowerCase() === requested.toLowerCase());
  if (!isUsdt && !asset) {
    return NextResponse.json(
      { error: "That payout asset is not in our cross-chain catalogue." },
      { status: 400 },
    );
  }
  const currencyId = isUsdt ? "USDT.BEP20" : asset!.id;
  const network = isUsdt ? "BEP20" : asset!.network;
  const provider = isUsdt ? null : "changenow";

  const address = parsed.data.address.trim();
  try {
    if (isUsdt) {
      if (!isBep20Address(address)) {
        throw new Error("Enter a valid USDT BEP20 address (0x + 40 hex).");
      }
    } else {
      validatePayoutAddress(address, network);
    }
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Enter a valid payout address." },
      { status: 400 },
    );
  }

  const decimals = settlementDecimals();
  let amountUnits: bigint;
  try {
    amountUnits = parseUnits(String(parsed.data.amount), decimals);
  } catch {
    return NextResponse.json({ error: "Enter a valid amount." }, { status: 400 });
  }
  if (amountUnits <= 0n) {
    return NextResponse.json(
      { error: "Amount must be greater than zero." },
      { status: 400 },
    );
  }

  // Minimum payout: below $1 the on-chain fee dominates the transfer.
  const MIN_WITHDRAWAL_USD = "1";
  if (amountUnits < parseUnits(MIN_WITHDRAWAL_USD, decimals)) {
    return NextResponse.json(
      { error: `Minimum withdrawal is $${MIN_WITHDRAWAL_USD}.` },
      { status: 400 },
    );
  }

  const settlement = await getMerchantSettlement(merchant.id);
  const available = parseUnits(settlement.available, decimals);
  if (amountUnits > available) {
    return NextResponse.json(
      { error: "Amount exceeds your available balance." },
      { status: 400 },
    );
  }

  const gross = formatUnits(amountUnits, decimals);
  const bps = settlement.commissionBps;
  const split = splitWithdrawal(gross, decimals, bps);
  const pct = (bps / 100).toFixed(bps % 100 === 0 ? 0 : 2);
  const commissionNote =
    bps === 0 ? "No gateway commission" : `${pct}% gateway commission: ${split.fee} USDT`;
  const note = isUsdt
    ? `${commissionNote} · payout ${split.net} USDT`
    : `${commissionNote} · convert ${split.net} USDT to ${currencyId} via cross-chain routing`;
  const created = await prisma.withdrawal.create({
    data: {
      merchantId: merchant.id,
      amount: gross,
      address,
      currencyId,
      network,
      provider,
      status: "pending",
      // Operator pays out `net` (USDT), or cross-chain routing converts it to `currencyId`.
      note,
    },
  });

  // Fail-closed reconciliation: the availability check above is a read followed
  // by a write, so two concurrent requests can both pass it. If the merchant's
  // ledger is now over-committed (outstanding withdrawals + refunds exceed the
  // credited balance), undo this request and ask the merchant to retry against
  // the settled figure.
  try {
    if (await isOverCommitted(merchant.id)) {
      await prisma.withdrawal.update({
        where: { id: created.id },
        data: {
          status: "rejected",
          note: "Auto-rejected: balance was already committed by another request.",
        },
      });
      return NextResponse.json(
        {
          error:
            "Your balance changed while the request was being placed. Please refresh and try again.",
        },
        { status: 409 },
      );
    }
  } catch (err) {
    // Never fail a valid request because the reconciliation read hiccuped.
    console.error("withdrawal reconciliation failed:", (err as Error).message);
  }

  // Instant payout: try to broadcast the USDT-BEP20 transfer on the spot so the
  // merchant gets the on-chain txid immediately. If the hot wallet cannot cover
  // it right now the request stays queued (still committed against the balance)
  // and the cron/operator sends it shortly.
  const instant = await payWithdrawalNow(created.id).catch((err) => ({
    paid: false as const,
    reason: (err as Error).message,
  }));

  let record = created;
  if (instant.paid) {
    const fresh = await prisma.withdrawal
      .findUnique({ where: { id: created.id } })
      .catch(() => null);
    if (fresh) record = fresh;
  }

  return NextResponse.json({
    ok: true,
    withdrawal: serialize(record, bps),
    commissionBps: bps,
    paid: Boolean(instant.paid),
    txid: instant.paid ? instant.txid ?? null : null,
    message: instant.paid
      ? "Sent instantly."
      : isUsdt
        ? "Withdrawal queued — it will be sent automatically and the transaction id will appear below."
        : "Cross-asset payout queued — the operator will confirm the quote and the transaction id will appear below.",
  });
}