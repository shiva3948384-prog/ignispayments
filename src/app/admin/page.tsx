import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { findCurrency } from "@/lib/currencies";
import { txUrlPrefix } from "@/lib/explorer";
import { formatUnits, parseUnits } from "@/lib/units";
import { checkEnv } from "@/lib/env";
import { getGasInfo } from "@/lib/sweep/consolidate";
import { getHotWalletInfo } from "@/lib/payout";
import { pendingConversions } from "@/lib/convert/tick";
import { FIXED_GAS_USD } from "@/lib/pricing";
import { SweepAction } from "./sweep-action";
import {
  commissionBpsForEmail,
  creditedUsd,
  getAdminPayoutAddress,
  getSwapFeeBps,
  splitWithdrawal,
} from "@/lib/settlement";
import { Icon } from "@/components/icons";
import { CopyId } from "@/components/copy-id";
import { AdminSettingsForm } from "./settings-form";
import { WithdrawalActions } from "./withdrawal-actions";
import { RefundActions } from "./refund-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "IgnisPayments Admin", robots: { index: false } };

function badge(status: string): string {
  if (["finished", "confirmed", "sent", "success", "paid"].includes(status)) {
    return "badge badge-live";
  }
  if (["expired", "failed", "cancelled", "rejected", "refunded"].includes(status)) {
    return "badge badge-dead";
  }
  if (["overpaid", "underpaid", "partially_paid"].includes(status)) {
    return "badge badge-warn";
  }
  return "badge";
}

function trimZeros(v: string): string {
  return v.includes(".") ? v.replace(/\.?0+$/, "") : v;
}

/**
 * USD value of the gas + swap fees the buyer paid on an invoice, derived from
 * the stored coin amounts (no extra columns needed).
 *
 *   base_coin = amount - gas_coin - swap_coin
 *   coin price at invoice time = base_usd / base_coin
 *   gas_usd  = gas_coin  * price
 *   swap_usd = swap_coin * price
 *
 * Returns zeros for rows with malformed/empty fee data instead of throwing.
 */
function feeUsd(p: {
  amount: string;
  baseAmount: string;
  feeAmount: string;
  networkFee: string;
  decimals: number;
}): { gasUsd: number; swapUsd: number; totalUsd: number } {
  const zero = { gasUsd: 0, swapUsd: 0, totalUsd: 0 };
  try {
    const d = p.decimals;
    const baseCoin =
      parseUnits(p.amount, d) -
      parseUnits(p.networkFee || "0", d) -
      parseUnits(p.feeAmount || "0", d);
    if (baseCoin <= 0n) return zero;
    const baseCoinNum = Number(formatUnits(baseCoin, d));
    const baseUsdNum = Number(p.baseAmount || "0");
    if (!(baseCoinNum > 0) || !(baseUsdNum > 0)) return zero;
    const price = baseUsdNum / baseCoinNum;
    const gasUsd = Number(p.networkFee || "0") * price;
    const swapUsd = Number(p.feeAmount || "0") * price;
    return { gasUsd, swapUsd, totalUsd: gasUsd + swapUsd };
  } catch {
    return zero;
  }
}

function countOf(rows: { status: string; _count: { _all: number } }[], s: string): number {
  return rows.find((r) => r.status === s)?._count._all ?? 0;
}

export default async function AdminPage() {
  if (!(await isAdmin())) redirect("/admin/login");

  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [
    merchantCount,
    merchant24h,
    paymentCount,
    payment24h,
    paymentsByStatus,
    finishedRows,
    sweepCount,
    sweepsByStatus,
    pendingHooks,
    failedHooks,
    recentPayments,
    recentSweeps,
    recentMerchants,
    pendingWithdrawals,
    recentWithdrawals,
    recentRefunds,
    sweepGasRows,
  ] = await Promise.all([
    prisma.merchant.count(),
    prisma.merchant.count({ where: { createdAt: { gte: since24h } } }),
    prisma.payment.count(),
    prisma.payment.count({ where: { createdAt: { gte: since24h } } }),
    prisma.payment.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.payment.findMany({
      where: { status: "finished" },
      select: {
        currencyId: true,
        decimals: true,
        amount: true,
        amountReceived: true,
        baseAmount: true,
        feeAmount: true,
        networkFee: true,
      },
    }),
    prisma.sweep.count(),
    prisma.sweep.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.webhookDelivery.count({ where: { status: "pending" } }),
    prisma.webhookDelivery.count({ where: { status: "failed" } }),
    prisma.payment.findMany({
      orderBy: { createdAt: "desc" },
      take: 12,
      select: {
        id: true,
        currencyId: true,
        symbol: true,
        network: true,
        decimals: true,
        amount: true,
        amountReceived: true,
        baseAmount: true,
        feeAmount: true,
        networkFee: true,
        netAmount: true,
        status: true,
        txid: true,
        createdAt: true,
        merchant: { select: { email: true } },
      },
    }),
    prisma.sweep.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        currencyId: true,
        amount: true,
        feeAmount: true,
        status: true,
        txid: true,
        createdAt: true,
        merchant: { select: { email: true } },
      },
    }),
    prisma.merchant.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
        _count: { select: { payments: true, apiKeys: true } },
      },
    }),
    prisma.withdrawal.findMany({
      where: { status: "pending" },
      orderBy: { createdAt: "asc" },
      take: 20,
      include: { merchant: { select: { email: true } } },
    }),
    prisma.withdrawal.findMany({
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { merchant: { select: { email: true } } },
    }),
    prisma.refund.findMany({
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { merchant: { select: { email: true } } },
    }),
    // BNB actually spent by sweeps (gas ledger, 18 dp) for the all-time total.
    prisma.sweep.findMany({
      where: { status: { in: ["sent", "confirmed"] } },
      select: { feeAmount: true },
    }),
  ]);

  // Settled volume per currency (BigInt, so no precision is lost).
  const totals = new Map<string, { decimals: number; sum: bigint }>();
  for (const r of finishedRows) {
    try {
      const units = parseUnits(r.amountReceived, r.decimals);
      const cur = totals.get(r.currencyId) ?? { decimals: r.decimals, sum: 0n };
      cur.sum += units;
      totals.set(r.currencyId, cur);
    } catch {
      /* skip a malformed row rather than failing the whole console */
    }
  }
  const volume = [...totals.entries()]
    .filter(([, v]) => v.sum > 0n)
    .map(([id, v]) => ({ id, amount: trimZeros(formatUnits(v.sum, v.decimals)) }))
    .sort((a, b) => a.id.localeCompare(b.id));

  // All-time fees the buyer paid (gas + swap), in USD, from finished invoices.
  let gasCollectedUsd = 0;
  let swapCollectedUsd = 0;
  for (const r of finishedRows) {
    const f = feeUsd(r);
    gasCollectedUsd += f.gasUsd;
    swapCollectedUsd += f.swapUsd;
  }
  gasCollectedUsd = Math.round(gasCollectedUsd * 100) / 100;
  swapCollectedUsd = Math.round(swapCollectedUsd * 100) / 100;

  // BNB actually spent moving deposits on-chain (sweep gas ledger).
  let sweepGasBnb = 0n;
  for (const s of sweepGasRows) {
    try {
      sweepGasBnb += parseUnits(s.feeAmount ?? "0", 18);
    } catch {
      /* skip malformed sweep fee */
    }
  }

  const env = checkEnv();

  const [adminPayout, swapFeeBps, gasInfo, hotWallet, conversions] = await Promise.all([
    getAdminPayoutAddress(),
    getSwapFeeBps(),
    getGasInfo(),
    getHotWalletInfo(),
    pendingConversions(25).catch(() => []),
  ]);

  const cards = [
    {
      label: "Merchants",
      value: merchantCount,
      note: `+${merchant24h} in 24h`,
    },
    {
      label: "Payments",
      value: paymentCount,
      note: `+${payment24h} in 24h · ${countOf(paymentsByStatus, "finished")} finished`,
    },
    {
      label: "Sweeps",
      value: sweepCount,
      note: `${countOf(sweepsByStatus, "confirmed")} confirmed · ${countOf(sweepsByStatus, "failed")} failed`,
    },
    {
      label: "Webhooks",
      value: pendingHooks + failedHooks,
      note: `${pendingHooks} pending · ${failedHooks} failed`,
    },
  ];

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="between">
        <div>
          <h1 className="page-title">Gateway overview</h1>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            Every merchant, payment and sweep on this deployment.
          </p>
        </div>
        <Link className="btn btn-sm" href="/api/health" target="_blank">
          /api/health
        </Link>
      </div>

      <div className="stat-grid" style={{ marginTop: 0 }}>
        {cards.map((c) => (
          <div className="card" key={c.label}>
            <div className="muted small">{c.label}</div>
            <div
              style={{
                fontSize: 32,
                fontWeight: 780,
                marginTop: 6,
                letterSpacing: "-0.02em",
              }}
            >
              {c.value}
            </div>
            <div className="muted small" style={{ marginTop: 4 }}>
              {c.note}
            </div>
          </div>
        ))}
      </div>

      <div className="grid-2" style={{ marginTop: 0, alignItems: "start" }}>
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 6 }}>
            Settlement settings
          </h2>
          <p className="muted small" style={{ margin: "0 0 12px" }}>
            USDT-BEP20 deposits are consolidated to your payout address. Buyers
            can pay in any supported coin; a flat $0.01 gas fee and a 0.5% swap fee are
            added in that coin. The gateway keeps 5% of each withdrawal, except
            for approved commission-free accounts.
          </p>
          <table className="table" style={{ marginBottom: 12 }}>
            <tbody>
              <tr>
                <td className="muted small">Gas fee (flat, every coin)</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  ${FIXED_GAS_USD.toFixed(2)}
                </td>
              </tr>
              <tr>
                <td className="muted small">Swap fee (non-settlement coins)</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  {trimZeros(String(swapFeeBps / 100))}%
                </td>
              </tr>
              <tr>
                <td className="muted small">USDT-BEP20 swap</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  0% (settlement coin)
                </td>
              </tr>
              <tr>
                <td className="muted small">Withdrawal commission</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  5%
                </td>
              </tr>
            </tbody>
          </table>
          <AdminSettingsForm payoutAddress={adminPayout} swapFeeBps={swapFeeBps} />
        </div>

        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            Gas wallet
          </h2>
          <table className="table">
            <tbody>
              <tr>
                <td className="muted small">Gas address</td>
                <td
                  className="mono small"
                  style={{ textAlign: "right", wordBreak: "break-all" }}
                >
                  {gasInfo.gasAddress ?? "—"}
                </td>
              </tr>
              <tr>
                <td className="muted small">Gas BNB</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  {trimZeros(gasInfo.gasBnb)}
                </td>
              </tr>
              <tr>
                <td className="muted small">Payout BNB</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  {trimZeros(gasInfo.adminBnb)}
                </td>
              </tr>
            </tbody>
          </table>
          <div
            className="alert alert-info"
            style={{ marginTop: 12, lineHeight: 1.55 }}
          >
            Send a little <b>BNB</b> to the gas address to fund deposit sweeps
            (~0.0003 BNB per payment). Without gas, confirmed USDT cannot move to
            your payout address. Keep a little BNB in the payout address too, for
            merchant withdrawals.
          </div>
          {!adminPayout && (
            <div className="alert alert-error" style={{ marginTop: 10 }}>
              No payout address set yet — deposits will not be consolidated.
            </div>
          )}
          {gasInfo.error && (
            <div className="muted small" style={{ marginTop: 8 }}>
              Gas balance unavailable: {gasInfo.error}
            </div>
          )}
        </div>
      </div>

      <div className="grid-2" style={{ marginTop: 0, alignItems: "start" }}>
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            Settled volume
          </h2>
          {volume.length === 0 ? (
            <p className="muted small">No settled payments yet.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Currency</th>
                  <th style={{ textAlign: "right" }}>Total received</th>
                </tr>
              </thead>
              <tbody>
                {volume.map((v) => (
                  <tr key={v.id}>
                    <td style={{ fontWeight: 600 }}>{v.id}</td>
                    <td style={{ textAlign: "right" }} className="mono">
                      {v.amount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div
            className="between muted small"
            style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}
          >
            <span>Gas collected</span>
            <span className="mono">${gasCollectedUsd.toFixed(2)}</span>
          </div>
          <div className="between muted small" style={{ marginTop: 6 }}>
            <span>Swap collected</span>
            <span className="mono">${swapCollectedUsd.toFixed(2)}</span>
          </div>
          <div className="between muted small" style={{ marginTop: 6 }}>
            <span>Total fees collected</span>
            <span className="mono">${(gasCollectedUsd + swapCollectedUsd).toFixed(2)}</span>
          </div>
          <div className="between muted small" style={{ marginTop: 6 }}>
            <span>Sweep gas spent</span>
            <span className="mono">{trimZeros(formatUnits(sweepGasBnb, 18))} BNB</span>
          </div>
        </div>

        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            System
          </h2>
          <table className="table">
            <tbody>
              <tr>
                <td className="muted small">Configuration</td>
                <td style={{ textAlign: "right" }}>
                  {env.ok ? (
                    <span className="badge badge-live">valid</span>
                  ) : (
                    <span className="badge badge-dead">
                      {env.errors.length} error(s)
                    </span>
                  )}
                  {env.warnings.length > 0 && (
                    <span className="badge" style={{ marginLeft: 6 }}>
                      {env.warnings.length} warning(s)
                    </span>
                  )}
                </td>
              </tr>
              <tr>
                <td className="muted small">Watcher</td>
                <td style={{ textAlign: "right" }} className="mono small">
                  {process.env.WATCHER_ENABLED === "true" ? "on" : "off"} ·{" "}
                  {process.env.WATCHER_INTERVAL_MS ?? "30000"}ms
                </td>
              </tr>
              <tr>
                <td className="muted small">Auto-sweep</td>
                <td style={{ textAlign: "right" }} className="mono small">
                  {process.env.SWEEP_ENABLED === "true" ? "on" : "off"}
                </td>
              </tr>
              <tr>
                <td className="muted small">Auto-swap</td>
                <td style={{ textAlign: "right" }} className="mono small">
                  {process.env.SWAP_ENABLED === "true" ? "on (BNB only)" : "off"}
                </td>
              </tr>
              <tr>
                <td className="muted small">Instant withdrawals</td>
                <td style={{ textAlign: "right" }} className="mono small">
                  {process.env.AUTO_PAYOUT_ENABLED === "true" ? "on" : "off"}
                </td>
              </tr>
              <tr>
                <td className="muted small">Network</td>
                <td style={{ textAlign: "right" }} className="mono small">
                  {process.env.NETWORK ?? "mainnet"}
                </td>
              </tr>
              <tr>
                <td className="muted small">Node</td>
                <td style={{ textAlign: "right" }} className="mono small">
                  {process.version}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2" style={{ marginTop: 0, alignItems: "start" }}>
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            Hot payout wallet
          </h2>
          <p className="muted small" style={{ margin: "0 0 12px" }}>
            Converted deposits collect here and the gateway pays merchants their
            balance (minus commission) from it. Keep a little BNB for gas.
          </p>
          <table className="table">
            <tbody>
              <tr>
                <td className="muted small">Address</td>
                <td
                  className="mono small"
                  style={{ textAlign: "right", wordBreak: "break-all" }}
                >
                  {hotWallet.address}
                </td>
              </tr>
              <tr>
                <td className="muted small">USDT balance</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  {trimZeros(hotWallet.usdt)}
                </td>
              </tr>
              <tr>
                <td className="muted small">BNB (gas)</td>
                <td className="mono small" style={{ textAlign: "right" }}>
                  {trimZeros(hotWallet.bnb)}
                </td>
              </tr>
            </tbody>
          </table>
          {hotWallet.error && (
            <div className="muted small" style={{ marginTop: 8 }}>
              Balance unavailable: {hotWallet.error}
            </div>
          )}
        </div>

        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 12 }}>
            Pending conversions
          </h2>
          <p className="muted small" style={{ margin: "0 0 12px" }}>
            Non-BSC deposits (TON/SOL/TRX/BTC/...) are held at their deposit
            address and must be converted to USDT-BEP20 by hand. BNB and
            USDT-BEP20 convert automatically.
          </p>
          {conversions.length === 0 ? (
            <p className="muted small">Nothing waiting — all clear.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Coin</th>
                  <th>Deposit address</th>
                  <th style={{ textAlign: "right" }}>Price (USDT)</th>
                </tr>
              </thead>
              <tbody>
                {conversions.map((c) => (
                  <tr key={c.id}>
                    <td style={{ fontWeight: 600 }}>{c.symbol}</td>
                    <td className="mono small" style={{ wordBreak: "break-all" }}>
                      {c.address}
                    </td>
                    <td style={{ textAlign: "right" }} className="mono small">
                      ${trimZeros(c.baseAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <div style={{ padding: "16px 18px 0" }}>
          <h2 className="card-title">Recent payments (all merchants)</h2>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Payment</th>
              <th>Merchant</th>
              <th>Price (USDT)</th>
              <th>Buyer sends</th>
              <th>Received</th>
              <th>Gas fee</th>
              <th>Swap fee</th>
              <th>Fees (USD)</th>
              <th>Credit (USDT)</th>
              <th>Status</th>
              <th>Tx</th>
              <th>Created</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {recentPayments.length === 0 ? (
              <tr>
                <td colSpan={13} className="muted">
                  No payments yet.
                </td>
              </tr>
            ) : (
              recentPayments.map((p) => {
                const cur = findCurrency(p.currencyId);
                const prefix = cur ? txUrlPrefix(cur) : null;
                const fees = feeUsd(p);
                return (
                  <tr key={p.id}>
                    <td>
                      <div className="mono" style={{ fontWeight: 600 }}>
                        <CopyId value={p.id} kind="Payment ID" />
                      </div>
                      <div className="muted small">
                        {p.symbol} · {p.network}
                      </div>
                    </td>
                    <td className="muted small" style={{ wordBreak: "break-all", maxWidth: 180 }}>
                      {p.merchant?.email ?? "—"}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} className="mono small">
                      ${trimZeros(p.baseAmount)}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {trimZeros(p.amount)}{" "}
                      <span className="muted small">{p.symbol}</span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} className="muted small">
                      {trimZeros(p.amountReceived)}{" "}
                      <span className="muted small">{p.symbol}</span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} className="muted small">
                      {trimZeros(p.networkFee)}{" "}
                      <span className="muted small">{p.symbol}</span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} className="muted small">
                      {trimZeros(p.feeAmount)}{" "}
                      <span className="muted small">{p.symbol}</span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} className="muted small">
                      ${fees.totalUsd.toFixed(2)}
                      <div className="muted small" style={{ opacity: 0.75 }}>
                        gas ${fees.gasUsd.toFixed(2)} · swap ${fees.swapUsd.toFixed(2)}
                      </div>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} className="muted small">
                      ${Number(creditedUsd(p) || 0).toFixed(2)}
                    </td>
                    <td>
                      <span className={badge(p.status)}>{p.status}</span>
                    </td>
                    <td className="small">
                      {p.txid && prefix ? (
                        <a
                          href={prefix + encodeURIComponent(p.txid)}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: "var(--blue)" }}
                        >
                          view <Icon name="arrowUpRight" size={12} />
                        </a>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                      {p.createdAt.toLocaleDateString()}
                    </td>
                    <td>
                      <div className="stack" style={{ gap: 6, alignItems: "flex-end" }}>
                        <Link className="btn btn-sm btn-ghost" href={`/pay/${p.id}`}>
                          Open
                        </Link>
                        {p.status === "finished" && <SweepAction paymentId={p.id} />}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <div style={{ padding: "16px 18px 0" }}>
          <h2 className="card-title">Recent sweeps</h2>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Sweep</th>
              <th>Merchant</th>
              <th>Amount</th>
              <th>Gas (BNB)</th>
              <th>Status</th>
              <th>Tx</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {recentSweeps.length === 0 ? (
              <tr>
                <td colSpan={7} className="muted">
                  No sweeps yet.
                </td>
              </tr>
            ) : (
              recentSweeps.map((s) => {
                const cur = findCurrency(s.currencyId);
                const prefix = cur ? txUrlPrefix(cur) : null;
                return (
                  <tr key={s.id}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      <CopyId value={s.id} kind="Sweep ID" />
                    </td>
                    <td className="muted small" style={{ wordBreak: "break-all", maxWidth: 180 }}>
                      {s.merchant?.email ?? "—"}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {trimZeros(s.amount)} {cur?.symbol ?? ""}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} className="mono small">
                      {s.feeAmount ? trimZeros(s.feeAmount) + " BNB" : "—"}
                    </td>
                    <td>
                      <span className={badge(s.status)}>{s.status}</span>
                    </td>
                    <td className="small">
                      {s.txid && prefix ? (
                        <a
                          href={prefix + encodeURIComponent(s.txid)}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: "var(--blue)" }}
                        >
                          view <Icon name="arrowUpRight" size={12} />
                        </a>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                      {s.createdAt.toLocaleDateString()}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <div style={{ padding: "16px 18px 0" }}>
          <h2 className="card-title">Merchant withdrawals</h2>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            {pendingWithdrawals.length} pending · instant USDT payouts are broadcast
            automatically when the hot wallet can cover them; cross-asset requests
            are converted through cross-chain routing and reconciled on the payout tick.
            Anything left here can be paid manually, then marked paid.
          </p>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Merchant</th>
              <th>Requested</th>
              <th>Net payout</th>
              <th>To</th>
              <th>Status</th>
              <th>Tx</th>
              <th>Requested</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {recentWithdrawals.length === 0 ? (
              <tr>
                <td colSpan={8} className="muted">
                  No withdrawals yet.
                </td>
              </tr>
            ) : (
              recentWithdrawals.map((w) => {
                const bps = commissionBpsForEmail(w.merchant?.email);
                const split = splitWithdrawal(w.amount, 18, bps);
                return (
                  <tr key={w.id}>
                    <td
                      className="muted small"
                      style={{ wordBreak: "break-all", maxWidth: 170 }}
                    >
                      {w.merchant?.email ?? "—"}
                    </td>
                    <td style={{ whiteSpace: "nowrap", fontWeight: 600 }}>
                      {trimZeros(w.amount)} USDT
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {w.quotedAmount
                        ? `${trimZeros(w.quotedAmount)} ${w.currencyId.split(".")[0].toUpperCase()}`
                        : `${trimZeros(split.net)} USDT`}
                      <div className="muted small" style={{ marginTop: 2 }}>
                        {bps === 0
                          ? "no fee"
                          : `${trimZeros(String(bps / 100))}% fee ${trimZeros(split.fee)}`}
                      </div>
                    </td>
                    <td
                      className="mono small"
                      style={{ wordBreak: "break-all", maxWidth: 170 }}
                    >
                      {w.address}
                      <div className="muted small" style={{ marginTop: 2 }}>
                        {w.currencyId} · {w.network}
                      </div>
                    </td>
                    <td>
                      <span className={badge(w.status)}>{w.status}</span>
                    </td>
                    <td
                      className="mono small"
                      style={{ wordBreak: "break-all", maxWidth: 150 }}
                    >
                      {w.txid ?? "—"}
                    </td>
                    <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                      {w.createdAt.toLocaleDateString()}
                    </td>
                    <td>
                      {w.status === "pending" ||
                      (w.currencyId !== "USDT.BEP20" &&
                        (w.status === "sending" || w.status === "processing")) ? (
                        <WithdrawalActions
                          id={w.id}
                          canPay={
                            w.currencyId !== "USDT.BEP20" &&
                            !["paid", "rejected", "failed"].includes(w.status)
                          }
                        />
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <div style={{ padding: "16px 18px 0" }}>
          <h2 className="card-title">Refunds</h2>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            Send the USDT-BEP20 amount to the buyer&apos;s address, then mark paid.
            Marking paid records the refund against the payment and fires a
            <span className="mono"> payment.refunded </span> webhook.
          </p>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Merchant</th>
              <th>Payment</th>
              <th>Amount</th>
              <th>To</th>
              <th>Status</th>
              <th>Tx</th>
              <th>Created</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {recentRefunds.length === 0 ? (
              <tr>
                <td colSpan={8} className="muted">
                  No refunds yet.
                </td>
              </tr>
            ) : (
              recentRefunds.map((r) => (
                <tr key={r.id}>
                  <td
                    className="muted small"
                    style={{ wordBreak: "break-all", maxWidth: 160 }}
                  >
                    {r.merchant?.email ?? "—"}
                  </td>
                  <td className="mono small">
                    <CopyId value={r.paymentId} kind="Payment ID" />
                  </td>
                  <td style={{ whiteSpace: "nowrap", fontWeight: 600 }}>
                    {trimZeros(r.amount)} USDT
                  </td>
                  <td
                    className="mono small"
                    style={{ wordBreak: "break-all", maxWidth: 170 }}
                  >
                    {r.address}
                  </td>
                  <td>
                    <span className={badge(r.status)}>{r.status}</span>
                  </td>
                  <td
                    className="mono small"
                    style={{ wordBreak: "break-all", maxWidth: 140 }}
                  >
                    {r.txid ?? "—"}
                  </td>
                  <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                    {r.createdAt.toLocaleDateString()}
                  </td>
                  <td>
                    {r.status === "pending" || r.status === "processing" ? (
                      <RefundActions id={r.id} />
                    ) : (
                      <span className="muted small">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <div style={{ padding: "16px 18px 0" }}>
          <h2 className="card-title">Recent merchants</h2>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Email</th>
              <th>Name</th>
              <th>API keys</th>
              <th>Payments</th>
              <th>Joined</th>
            </tr>
          </thead>
          <tbody>
            {recentMerchants.map((m) => (
              <tr key={m.id}>
                <td style={{ fontWeight: 600, wordBreak: "break-all" }}>{m.email}</td>
                <td className="muted small">{m.name ?? "—"}</td>
                <td>{m._count.apiKeys}</td>
                <td>{m._count.payments}</td>
                <td className="muted small">{m.createdAt.toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
