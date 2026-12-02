"use client";

import { useEffect, useRef, useState } from "react";
import { BrandMark, Icon } from "@/components/icons";

/** Everything that changes when the buyer switches coin. */
export type CheckoutView = {
  status: string;
  amount: string;
  currency: string;
  currency_id: string;
  network: string;
  address: string;
  coin_name: string;
  logo: string;
  min_confirmations: number;
  qr: string;
  qr_uri: string | null;
  /** Whether mainstream wallets understand the amount-bearing QR for this coin. */
  qr_amount_supported: boolean;
  payment_uri: string;
  explorer_tx_prefix: string | null;
  /** Fee breakdown: base is USD; gas/swap are in the paid coin. */
  base_usd: string;
  gas_fee: string;
  swap_fee: string;
  gas_fee_usd: string | null;
  swap_fee_usd: string | null;
  total_usd: string | null;
  /** True when the buyer pays a catalogue asset converted by the provider. */
  cross_chain?: boolean;
  /** Expected USDT-BEP20 settlement for a cross-chain order. */
  expected_usdt?: string;
  /** Memo/destination tag required by some pay-in networks. */
  extra_id?: string | null;
};

export type CoinOption = {
  id: string;
  symbol: string;
  name: string;
  network: string;
  logo: string;
};

export type NetworkOption = {
  code: string;
  label: string;
  count: number;
};

type Props = {
  id: string;
  merchant: string;
  expiresAt: string;
  /** Server wall-clock at render time (ISO) so SSR and client agree. */
  serverNow: string;
  successUrl: string | null;
  cancelUrl: string | null;
  partiallyPaidUrl: string | null;
  description: string | null;
  orderId: string | null;
  initial: CheckoutView;
  networks: NetworkOption[];
};

type Live = {
  status: string;
  confirmations: number;
  amount_received: string;
  txid: string | null;
  refund_address: string | null;
  /** Actual amount received in the buyer's asset (cross-chain only). */
  payin_received: string | null;
};

/** How often the checkout asks the server for fresh on-chain state. */
const POLL_MS = 3000;

/**
 * Statuses that will not change on their own, so polling can stop:
 * finished (paid), expired (nothing arrived), overpaid / underpaid (merchant
 * has to step in).
 */
const TERMINAL = new Set([
  "finished",
  "expired",
  "overpaid",
  "underpaid",
  "cancelled",
  "refunded",
  "failed",
]);

const LABELS: Record<string, string> = {
  waiting: "Waiting for payment",
  confirming: "Processing your transaction",
  partially_paid: "Awaiting remaining amount",
  overpaid: "Overpaid",
  underpaid: "Underpaid",
  finished: "Payment complete",
  expired: "Expired",
  cancelled: "Cancelled",
  refunded: "Refunded",
  failed: "Failed",
};

function statusClass(status: string): string {
  if (status === "finished") return "status-done";
  if (status === "confirming" || status === "partially_paid") return "status-confirming";
  if (
    status === "expired" ||
    status === "underpaid" ||
    status === "cancelled" ||
    status === "refunded" ||
    status === "failed"
  ) {
    return "status-dead";
  }
  if (status === "overpaid") return "status-warn";
  return "status-waiting";
}

function trimZeros(v: string): string {
  if (!v.includes(".")) return v;
  return v.replace(/\.?0+$/, "");
}

/** Round a decimal string UP to at most `dp` places (so the shown amount is payable). */
function roundUpDecimal(v: string, dp: number): string {
  if (!/^\d+(\.\d+)?$/.test(v)) return v;
  const [whole, frac = ""] = v.split(".");
  if (frac.length <= dp) return trimZeros(v);
  const keep = frac.slice(0, dp);
  const rest = frac.slice(dp);
  let digits = BigInt(`${whole}${keep}` || "0");
  if (/[1-9]/.test(rest)) digits += 1n;
  const s = digits.toString().padStart(dp + 1, "0");
  const w = s.slice(0, s.length - dp);
  const f = s.slice(s.length - dp).replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}

/** Human, payable crypto amount (XRP has 6 decimals; others 8). */
function formatCrypto(v: string, currency: string): string {
  const dp = currency.trim().toUpperCase() === "XRP" ? 6 : 8;
  return roundUpDecimal(v, dp);
}

function formatUsd(v: string): string {
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(2) : v;
}

function formatUsdt(v: string): string {
  return roundUpDecimal(v, 6);
}

function fmt(n: number): string {
  return n.toString().padStart(2, "0");
}

/** Exact decimal subtraction (no floating point) — returns a fixed string. */
function subDecimal(a: string, b: string): string {
  const [ai, af = ""] = a.split(".");
  const [bi, bf = ""] = b.split(".");
  const scale = Math.max(af.length, bf.length);
  const A = BigInt((ai || "0") + af.padEnd(scale, "0"));
  const B = BigInt((bi || "0") + bf.padEnd(scale, "0"));
  const diff = A - B;
  const neg = diff < 0n;
  const abs = (neg ? -diff : diff).toString().padStart(scale + 1, "0");
  const body = scale > 0 ? `${abs.slice(0, -scale)}.${abs.slice(-scale)}` : abs;
  return (neg ? "-" : "") + body;
}

function viewFromJson(d: {
  status?: string;
  amount: string;
  currency: string;
  currency_id: string;
  network: string;
  address: string;
  coin_name?: string;
  logo?: string;
  min_confirmations?: number;
  qr: string;
  qr_uri: string | null;
  qr_amount_supported?: boolean;
  payment_uri: string;
  explorer_tx_prefix: string | null;
  base_usd: string;
  gas_fee: string;
  swap_fee: string;
  gas_fee_usd?: string | null;
  swap_fee_usd?: string | null;
  total_usd?: string | null;
  cross_chain?: boolean;
  expected_usdt?: string;
  extra_id?: string | null;
}): CheckoutView {
  return {
    status: d.status ?? "waiting",
    amount: d.amount,
    currency: d.currency,
    currency_id: d.currency_id,
    network: d.network,
    address: d.address,
    coin_name: d.coin_name ?? d.currency,
    logo: d.logo ?? "",
    min_confirmations: d.min_confirmations ?? 1,
    qr: d.qr,
    qr_uri: d.qr_uri,
    qr_amount_supported: d.qr_amount_supported ?? true,
    payment_uri: d.payment_uri,
    explorer_tx_prefix: d.explorer_tx_prefix,
    base_usd: d.base_usd,
    gas_fee: d.gas_fee,
    swap_fee: d.swap_fee,
    gas_fee_usd: d.gas_fee_usd ?? null,
    swap_fee_usd: d.swap_fee_usd ?? null,
    total_usd: d.total_usd ?? null,
    cross_chain: d.cross_chain ?? false,
    expected_usdt: d.expected_usdt,
    extra_id: d.extra_id ?? null,
  };
}

export function CheckoutClient(p: Props) {
  const [view, setView] = useState<CheckoutView>(p.initial);
  const [live, setLive] = useState<Live>({
    status: p.initial.status,
    confirmations: 0,
    amount_received: "0",
    txid: null,
    refund_address: null,
    payin_received: null,
  });
  const [copied, setCopied] = useState<"address" | "amount" | "ref" | "extra" | null>(null);
  const [qrMode, setQrMode] = useState<"address" | "amount">(
    p.initial.qr_uri && p.initial.qr_amount_supported ? "amount" : "address",
  );
  const [now, setNow] = useState(() => Date.parse(p.serverNow));
  const redirected = useRef(false);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [manualHit, setManualHit] = useState<"idle" | "found" | "none">("idle");
  const [ready, setReady] = useState(
    p.initial.cross_chain ||
      p.initial.currency_id !== "USDT.BEP20" ||
      p.initial.status !== "waiting",
  );
  const [selectedNetwork, setSelectedNetwork] = useState<string | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null);
  const [networkCurrencies, setNetworkCurrencies] = useState<CoinOption[]>([]);
  const [loadingCurrencies, setLoadingCurrencies] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [refundInput, setRefundInput] = useState("");
  const [refundSaving, setRefundSaving] = useState(false);
  const [refundSaved, setRefundSaved] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);

  // Poll the public status endpoint, stopping once the payment is terminal.
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    async function tick() {
      try {
        const res = await fetch(`/api/pay/${p.id}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        setLive((prev) => ({
          status: data.status,
          confirmations: data.confirmations,
          amount_received: data.amount_received,
          txid: data.txid ?? null,
          refund_address: data.refund_address ?? null,
          payin_received: data.payin_received ?? prev.payin_received,
        }));
        setCheckedAt(Date.now());
        if (TERMINAL.has(data.status) && timer) clearInterval(timer);
      } catch {
        /* transient network error — next tick retries */
      }
    }
    tick();
    timer = setInterval(tick, POLL_MS);
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [p.id]);

  // Countdown clock.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Keep the refund-address field in sync with what the server has, unless the
  // buyer is mid-edit (we only prefill when the box is still empty).
  useEffect(() => {
    if (live.refund_address && refundInput === "") {
      setRefundInput(live.refund_address);
    }
  }, [live.refund_address, refundInput]);

  const done = live.status === "finished";
  const overpaid = live.status === "overpaid";
  const underpaid = live.status === "underpaid";
  const dead = live.status === "expired";
  // States where no further on-chain movement is expected or wanted.
  const stopped =
    live.status === "cancelled" ||
    live.status === "refunded" ||
    live.status === "failed";
  const expired = new Date(p.expiresAt).getTime() - now <= 0 && live.status === "waiting";
  const expiresMs = new Date(p.expiresAt).getTime() - now;
  const secs = Math.max(0, Math.floor(expiresMs / 1000));
  const hh = Math.floor(secs / 3600);
  const mm = Math.floor((secs % 3600) / 60);
  const ss = secs % 60;

  // Once the buyer's payment is complete (exact amount, or overpaid), send them
  // back to the merchant's return/success URL if one was supplied.
  const shouldReturn = live.status === "finished" || live.status === "overpaid";
  useEffect(() => {
    if (shouldReturn && p.successUrl && !redirected.current) {
      redirected.current = true;
      setTimeout(() => {
        window.location.href = p.successUrl!;
      }, 2000);
    }
  }, [shouldReturn, p.successUrl]);

  async function copy(what: "address" | "amount" | "ref" | "extra") {
    const value =
      what === "address"
        ? view.address
        : what === "amount"
          ? formatCrypto(view.amount, view.currency)
          : what === "extra"
            ? view.extra_id ?? ""
            : p.id;
    try {
      await navigator.clipboard?.writeText(value);
    } catch {
      /* clipboard unavailable — the value stays selectable on screen */
    }
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  }

  // Restore the "payment created" state for this tab. The URL marker also
  // survives a reload/share when the buyer chose the default USDT option.
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get("ready") === "1") {
        setReady(true);
        return;
      }
      if (sessionStorage.getItem(`pay-ready-${p.id}`) === "1") setReady(true);
    } catch {
      /* ignore */
    }
  }, [p.id]);

  // Load the currencies for the selected network on demand. The page only
  // ships the network list, which keeps the initial edge render small.
  useEffect(() => {
    if (!selectedNetwork) {
      setNetworkCurrencies([]);
      setSelectedCurrency(null);
      setLoadingCurrencies(false);
      return;
    }
    let cancelled = false;
    setLoadingCurrencies(true);
    setSelectedCurrency(null);
    fetch(
      `/api/pay/${p.id}/currencies?network=${encodeURIComponent(selectedNetwork)}`,
      { cache: "no-store" },
    )
      .then((res) => (res.ok ? res.json() : { currencies: [] }))
      .then((data) => {
        if (cancelled) return;
        const list: CoinOption[] = Array.isArray(data.currencies)
          ? data.currencies
          : [];
        setNetworkCurrencies(list);
        if (list.length === 1) setSelectedCurrency(list[0].id);
      })
      .catch(() => {
        if (!cancelled) setNetworkCurrencies([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingCurrencies(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedNetwork, p.id]);

  function markReady() {
    setReady(true);
    try {
      sessionStorage.setItem(`pay-ready-${p.id}`, "1");
    } catch {
      /* ignore */
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("ready", "1");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* ignore */
    }
  }

  // Create the payment for the network/currency the buyer chose. Nothing is
  // shown or payable until this succeeds.
  async function createSelectedPayment() {
    if (!selectedCurrency || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      if (selectedCurrency === view.currency_id) {
        markReady();
        return;
      }
      const res = await fetch(`/api/pay/${p.id}/select`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currency_id: selectedCurrency }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.error ?? "Could not create this payment.");
        return;
      }
      const next = viewFromJson(data);
      setView(next);
      setQrMode(next.qr_uri && next.qr_amount_supported ? "amount" : "address");
      setCopied(null);
      setManualHit("idle");
      markReady();
    } catch {
      setCreateError("Network error — please try again.");
    } finally {
      setCreating(false);
    }
  }

  // Buyer-triggered cancellation. Allowed only while nothing has been paid; the
// server enforces this too. Sends the buyer to the merchant's cancel_url when
// one was supplied, otherwise shows the cancelled state in place.
  async function cancelPayment() {
    if (cancelling) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/pay/${p.id}/cancel`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCancelError(data.error ?? "Could not cancel this payment.");
        return;
      }
      setLive((prev) => ({ ...prev, status: "cancelled" }));
      const target = data.cancel_url ?? p.cancelUrl;
      if (target) window.location.href = target;
    } catch {
      setCancelError("Network error — please try again.");
    } finally {
      setCancelling(false);
    }
  }

  // Save the buyer's optional USDT-BEP20 refund address. This is the only way
  // the operator can return funds, because a crypto payment does not reveal a
  // reusable refund address.
  async function saveRefundAddress() {
    if (refundSaving) return;
    setRefundSaving(true);
    setRefundError(null);
    setRefundSaved(false);
    try {
      const res = await fetch(`/api/pay/${p.id}/refund-address`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: refundInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRefundError(data.error ?? "Could not save the address.");
        return;
      }
      const saved = data.refund_address ?? refundInput.trim();
      setLive((prev) => ({ ...prev, refund_address: saved }));
      setRefundInput(saved);
      setRefundSaved(true);
    } catch {
      setRefundError("Network error — please try again.");
    } finally {
      setRefundSaving(false);
    }
  }

  // Buyer-triggered on-chain re-read. `?force=1` jumps the 3 s poll throttle
  // (down to a 1 s floor) so a fresh payment is detected the moment they ask,
  // instead of waiting for the next automatic poll.
  async function checkNow() {
    if (checking) return;
    setChecking(true);
    setManualHit("idle");
    try {
      const res = await fetch(`/api/pay/${p.id}?force=1`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setLive((prev) => ({
        status: data.status,
        confirmations: data.confirmations,
        amount_received: data.amount_received,
        txid: data.txid ?? null,
        refund_address: data.refund_address ?? null,
        payin_received: data.payin_received ?? prev.payin_received,
      }));
      setCheckedAt(Date.now());
      setManualHit(
        data.status === "waiting" || data.status === "expired" ? "none" : "found",
      );
    } catch {
      /* transient network error — the automatic poll retries shortly */
    } finally {
      setChecking(false);
    }
  }

  const displayStatus = expired ? "expired" : live.status;
  const requiredNum = Number(view.amount) || 0;
  // Cross-chain: the provider reports the actual received amount in the
  // buyer's asset. Native: the watcher reports it directly.
  const receivedRaw = view.cross_chain
    ? live.payin_received ?? ""
    : live.amount_received;
  const receivedNum = Number(receivedRaw) || 0;
  const payinKnown = !view.cross_chain || live.payin_received != null;
  const pct = requiredNum > 0 ? Math.min(100, (receivedNum / requiredNum) * 100) : 0;
  const txUrl =
    live.txid && view.explorer_tx_prefix
      ? view.explorer_tx_prefix + encodeURIComponent(live.txid)
      : null;

  const shortRef = p.id.length > 14 ? `${p.id.slice(0, 8)}...${p.id.slice(-4)}` : p.id;
  const orderCode = p.orderId ?? shortRef;
  const received = formatCrypto(receivedRaw || "0", view.currency);
  const shortBy = formatCrypto(subDecimal(view.amount, receivedRaw || "0"), view.currency);
  const extraBy = formatCrypto(subDecimal(receivedRaw || "0", view.amount), view.currency);
  const awaitingTopUp = live.status === "partially_paid" && receivedNum > 0;
  const processing = live.status === "confirming";
  // The "check now" bar shows only while a re-check could still change things.
  const canManualCheck = !done && !dead && !expired && !stopped;
  const showStayNotice = canManualCheck && !overpaid && !underpaid;
  const checkedAgo =
    checkedAt == null ? null : Math.max(0, Math.round((now - checkedAt) / 1000));
  if (!ready) {
    const wizardExpired =
      expired || new Date(p.expiresAt).getTime() - now <= 0;
    return (
      <div className="checkout-card">
        <div className="checkout-top">
          <div className="checkout-coin">
            <div>
              <div style={{ fontWeight: 700 }}>{p.merchant}</div>
              <div className="muted small">
                Invoice {formatUsd(p.initial.base_usd)} USD
              </div>
            </div>
          </div>
          <span
            className={`status-pill ${wizardExpired ? "status-dead" : "status-waiting"}`}
            role="status"
          >
            <span className="sd" />
            {wizardExpired ? "Expired" : "Choose payment"}
          </span>
        </div>

        <div className="checkout-refs">
          <div>
            <span className="k">Order code</span>
            <span className="v mono">{orderCode}</span>
          </div>
          <div>
            <span className="k">Reference</span>
            <span className="v mono">{p.id}</span>
          </div>
        </div>

        <p className="muted small" style={{ margin: "4px 0 0" }}>
          Choose the network you will pay on, then the currency. If a network has
          only one currency it is selected automatically. Nothing is payable
          until you press Create payment.
        </p>

        <div className="stack" style={{ gap: 14, marginTop: 16 }}>
          <div>
            <div className="muted small" style={{ marginBottom: 6 }}>
              Network
            </div>
            <select
              className="input"
              value={selectedNetwork ?? ""}
              onChange={(e) => setSelectedNetwork(e.target.value || null)}
              disabled={creating || wizardExpired}
              aria-label="Payment network"
            >
              <option value="">Select a network</option>
              {p.networks.map((n) => (
                <option key={n.code} value={n.code}>
                  {n.label} ({n.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="muted small" style={{ marginBottom: 6 }}>
              Currency
            </div>
            <select
              className="input"
              value={selectedCurrency ?? ""}
              onChange={(e) => setSelectedCurrency(e.target.value || null)}
              disabled={!selectedNetwork || loadingCurrencies || creating || wizardExpired}
              aria-label="Payment currency"
            >
              <option value="">
                {loadingCurrencies
                  ? "Loading currencies..."
                  : selectedNetwork
                    ? "Select a currency"
                    : "Select a network first"}
              </option>
              {networkCurrencies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.symbol} — {c.name}
                </option>
              ))}
            </select>
            {networkCurrencies.length === 1 && (
                <div className="muted small" style={{ marginTop: 6 }}>
                  This network has only one currency; it is selected
                  automatically.
                </div>
              )}
          </div>
        </div>

        {createError && (
          <div className="alert alert-error" style={{ marginTop: 12 }}>
            {createError}
          </div>
        )}

        <div style={{ marginTop: 18 }}>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            style={{ width: "100%" }}
            onClick={createSelectedPayment}
            disabled={!selectedCurrency || creating || wizardExpired}
          >
            {wizardExpired
              ? "Invoice expired"
              : creating
                ? "Creating payment..."
                : "Create payment"}
          </button>
        </div>

        <p
          className="muted small"
          style={{ marginTop: 12, textAlign: "center" }}
        >
          Powered &amp; secured by IgnisPayments
        </p>
      </div>
    );
  }

  return (
    <div className="checkout-card">
      <div className="checkout-top">
        <div className="checkout-coin">
          {view.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={view.logo} alt={view.currency} width={40} height={40} />
          ) : null}
          <div>
            <div style={{ fontWeight: 700 }}>{view.coin_name}</div>
            <div className="muted small">
              {view.currency} · {view.network}
            </div>
          </div>
        </div>
        <span
          className={`status-pill ${statusClass(displayStatus)}`}
          role="status"
          aria-live="polite"
        >
          <span className="sd" />
          {LABELS[displayStatus] ?? displayStatus}
        </span>
      </div>

      {/* Order code + reference are shown on every single transaction, and are
          what the buyer quotes to the merchant in any support conversation. */}
      <div className="checkout-refs">
        <div>
          <span className="k">Order code</span>
          <span className="v mono">{orderCode}</span>
        </div>
        <div>
          <span className="k">Reference</span>
          <span className="v mono">{p.id}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => copy("ref")}
            aria-label="Copy payment reference"
          >
            {copied === "ref" ? <Icon name="check" size={14} /> : "Copy"}
          </button>
        </div>
      </div>

      {p.description && (
        <p className="muted small" style={{ margin: "2px 0 0" }}>
          {p.description}
        </p>
      )}

      {canManualCheck && (
        <div className="check-now">
          <button
            type="button"
            className="btn btn-sm"
            onClick={checkNow}
            disabled={checking}
          >
            {checking ? (
              <span className="spinner" aria-hidden />
            ) : (
              <Icon name="refresh" size={14} />
            )}
            {checking ? "Checking..." : "I've paid — check now"}
          </button>
          <span className="check-now-note muted small" aria-live="polite">
            {checking
              ? "Reading the blockchain..."
              : manualHit === "found"
                ? "Payment detected — status updating."
                : manualHit === "none"
                  ? "No payment seen at this address yet."
                  : checkedAgo == null
                    ? "Checks automatically while this page stays open."
                    : checkedAgo <= 1
                      ? "Checked just now."
                      : `Checked ${checkedAgo}s ago.`}
          </span>
        </div>
      )}

      <div className="pay-amount">
        <div
          className="big"
          style={
            formatCrypto(view.amount, view.currency).length > 14
              ? { fontSize: 30, wordBreak: "break-all" }
              : undefined
          }
        >
          {formatCrypto(view.amount, view.currency)}
        </div>
        <div className="unit">
          send exactly this amount on {view.network || view.currency}
        </div>
      </div>

      {view.cross_chain && (
        <div className="alert alert-info" style={{ display: "flex", gap: 10 }}>
          <Icon name="globe" size={15} />
          <span>
            Send exactly <b>{formatCrypto(view.amount, view.currency)} {view.currency}</b>. The
            provider converts it to{" "}
            <b>~{formatUsdt(view.expected_usdt ?? "0")} USDT-BEP20</b> for the
            merchant. Provider network and liquidity fees are included in the
            amount shown.
          </span>
        </div>
      )}

      {/* Transparent fee breakdown: the merchant's price plus the live gas and
          swap fees charged in the coin the buyer is paying with. Cross-chain
          orders have the provider fee embedded in the quoted crypto amount. */}
      {view.cross_chain ? (
        <div className="fee-lines">
          <div>
            <span>Price</span>
            <span>${formatUsd(view.base_usd)}</span>
          </div>
          <div>
            <span>Provider fee</span>
            <span className="muted">included in the amount</span>
          </div>
        </div>
      ) : (
        <div className="fee-lines">
          <div>
            <span>Price</span>
            <span>${formatUsd(view.base_usd)}</span>
          </div>
          <div>
            <span>Network gas fee</span>
            <span>
              {formatCrypto(view.gas_fee, view.currency)} {view.currency}
              {view.gas_fee_usd ? (
                <em className="muted"> (${view.gas_fee_usd})</em>
              ) : null}
            </span>
          </div>
          <div>
            <span>Swap fee</span>
            <span>
              {formatCrypto(view.swap_fee, view.currency)} {view.currency}
              {view.swap_fee_usd ? (
                <em className="muted"> (${view.swap_fee_usd})</em>
              ) : null}
            </span>
          </div>
        </div>
      )}

      {showStayNotice && (
        <div className="pay-notice">
          <Icon name="alert" size={15} />
          <span>
            <b>Keep this page open until it shows “Payment complete”.</b>{" "}
            Minimizing the browser or switching to your wallet app to pay is
            fine — your payment is still detected. Come back here, or press
            “I&apos;ve paid — check now”, to watch it confirm.
          </span>
        </div>
      )}

      {processing && (
        <div className="alert alert-info" style={{ display: "flex", gap: 10 }}>
          <span className="spinner" aria-hidden />
          <span>
            {view.cross_chain ? (
              <>
                <b>Processing your deposit.</b> The provider is converting it to
                USDT-BEP20. This page will update automatically.
              </>
            ) : (
              <>
                <b>Processing your transaction.</b> We can see it on-chain and are
                waiting for {view.min_confirmations - live.confirmations > 0
                  ? `${view.min_confirmations - live.confirmations} more confirmation${
                      view.min_confirmations - live.confirmations === 1 ? "" : "s"
                    }`
                  : "confirmations"}
                . Please keep this page open.
              </>
            )}
          </span>
        </div>
      )}

      {(receivedNum > 0 || awaitingTopUp) && !done && !overpaid && !underpaid && !dead && !expired && (
        <div className="pay-progress">
          <div className="between">
            <span className="muted small">Received so far</span>
            <span className="small" style={{ fontWeight: 700 }}>
              {received} / {formatCrypto(view.amount, view.currency)} {view.currency}
            </span>
          </div>
          <div className="bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          {awaitingTopUp && (
            <div className="muted small" style={{ marginTop: 6 }}>
              Send the remaining{" "}
              <b>
                {shortBy} {view.currency}
              </b>{" "}
              to complete this payment.
            </div>
          )}
        </div>
      )}

      {overpaid && (
        <div className="alert alert-error">
          <b>You have paid over the requested amount.</b>
          <div style={{ marginTop: 6 }}>
            Received {received} {view.currency}, but this order was for{" "}
            {formatCrypto(view.amount, view.currency)} {view.currency} ({extraBy} {view.currency} extra).
          </div>
          <div style={{ marginTop: 6 }}>
            Please contact the merchant with your order code{" "}
            <b className="mono">{orderCode}</b> and reference{" "}
            <b className="mono">{p.id}</b> to sort out the difference.
          </div>
        </div>
      )}

      {underpaid && (
        <div className="alert alert-error">
          <b>You have not paid the full amount.</b>
          {view.cross_chain && !payinKnown ? (
            <div style={{ marginTop: 6 }}>
              The provider reported an underpayment. Refreshing the detected
              deposit amount…
            </div>
          ) : (
            <div style={{ marginTop: 6 }}>
              Received {received} {view.currency} of the required{" "}
              {formatCrypto(view.amount, view.currency)} {view.currency} ({shortBy}{" "}
              {view.currency} short).
            </div>
          )}
          <div style={{ marginTop: 6 }}>
            Please contact the merchant with your order code{" "}
            <b className="mono">{orderCode}</b> and reference{" "}
            <b className="mono">{p.id}</b> for your funds.
          </div>
        </div>
      )}

      {!done && !overpaid && !underpaid && !dead && !expired && !stopped && !processing && (
        <>
          <div className="qr-wrap">
            {view.qr_uri && (
              <div className="seg" role="tablist" aria-label="QR code content">
                <button
                  type="button"
                  role="tab"
                  aria-selected={qrMode === "amount"}
                  className={qrMode === "amount" ? "on" : ""}
                  onClick={() => setQrMode("amount")}
                >
                  Address + amount
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={qrMode === "address"}
                  className={qrMode === "address" ? "on" : ""}
                  onClick={() => setQrMode("address")}
                >
                  Address only
                </button>
              </div>
            )}
            <div className="qr">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrMode === "amount" && view.qr_uri ? view.qr_uri : view.qr}
                alt="Payment QR code"
                width={220}
                height={220}
              />
            </div>
            <a className="qr-hint muted small" href={view.payment_uri}>
              Open in wallet app
              <Icon name="arrowUpRight" size={13} />
            </a>
            {qrMode === "amount" && !view.qr_amount_supported && (
              <div className="muted small" style={{ marginTop: 6, maxWidth: 280 }}>
                Some wallets (e.g. Binance) read only the address from this QR —
                send the exact amount shown below.
              </div>
            )}
          </div>

          <div className="addr-label">Exact amount</div>
          <div className="addr-row">
            <div className="code">
              {formatCrypto(view.amount, view.currency)} {view.currency}
            </div>
            <button className="btn btn-sm" onClick={() => copy("amount")}>
              {copied === "amount" ? <Icon name="check" size={14} /> : "Copy"}
            </button>
          </div>

          <div className="addr-label" style={{ marginTop: 14 }}>
            Send to this {view.network} address
          </div>
          <div className="addr-row">
            <div className="code">{view.address}</div>
            <button className="btn btn-sm" onClick={() => copy("address")}>
              {copied === "address" ? <Icon name="check" size={14} /> : "Copy"}
            </button>
          </div>

          {view.extra_id ? (
            <>
              <div className="addr-label" style={{ marginTop: 14 }}>
                Memo / destination tag (required)
              </div>
              <div className="addr-row">
                <div className="code">{view.extra_id}</div>
                <button className="btn btn-sm" onClick={() => copy("extra")}>
                  {copied === "extra" ? <Icon name="check" size={14} /> : "Copy"}
                </button>
              </div>
            </>
          ) : null}

          <div className="between" style={{ marginTop: 16 }}>
            <span className="countdown">
              <Icon name="clock" size={14} /> expires in {hh > 0 ? `${hh}:` : ""}
              {fmt(mm)}:{fmt(ss)}
            </span>
            {live.status === "partially_paid" && (
              <span className="muted small">
                {live.confirmations}/{view.min_confirmations} confirmations
              </span>
            )}
          </div>

          {awaitingTopUp && p.partiallyPaidUrl && (
            <div style={{ marginTop: 10 }}>
              <a className="btn btn-sm" href={p.partiallyPaidUrl}>
                Continue on merchant site
                <Icon name="arrowUpRight" size={13} />
              </a>
            </div>
          )}

          {live.status === "waiting" && receivedNum === 0 && (
            <div style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={cancelPayment}
                disabled={cancelling}
              >
                {cancelling ? <span className="spinner" aria-hidden /> : <Icon name="close" size={13} />}
                {cancelling ? "Cancelling..." : "Cancel this payment"}
              </button>
              {cancelError && (
                <div className="muted small" style={{ color: "var(--danger, #f0616d)", marginTop: 6 }}>
                  {cancelError}
                </div>
              )}
            </div>
          )}

          <div className="checkout-foot">
            Send <b>exactly {formatCrypto(view.amount, view.currency)} {view.currency}</b> on the{" "}
            <b>{view.network}</b> network. Paying more or less than this exact
            amount is flagged as overpaid/underpaid and has to be settled with
            the merchant. Sending any other coin or network may result in loss
            of funds.
          </div>
        </>
      )}

      {!stopped && (
        <div
          style={{
            marginTop: 16,
            borderTop: "1px solid var(--border-soft)",
            paddingTop: 14,
          }}
        >
          <div className="addr-label" style={{ margin: 0 }}>
            Refund address (optional)
          </div>
          <div className="muted small" style={{ margin: "4px 0 8px" }}>
            USDT-BEP20 only. Used solely if this payment ever has to be refunded.
            We never ask for a seed phrase or private key.
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              className="input mono"
              type="text"
              spellCheck={false}
              autoComplete="off"
              placeholder="0x…"
              value={refundInput}
              onChange={(e) => {
                setRefundInput(e.target.value);
                setRefundSaved(false);
              }}
              disabled={refundSaving}
              style={{ flex: 1, minWidth: 0 }}
              aria-label="USDT-BEP20 refund address"
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={saveRefundAddress}
              disabled={refundSaving || !refundInput.trim()}
            >
              {refundSaving ? "Saving..." : refundSaved ? "Saved" : "Save"}
            </button>
          </div>
          {refundError && (
            <div
              className="muted small"
              style={{ color: "var(--danger, #f0616d)", marginTop: 6 }}
            >
              {refundError}
            </div>
          )}
        </div>
      )}

      {done ? (
        <div className="alert alert-ok alert-done">
          <Icon name="check" size={16} /> Exact amount received and confirmed. Thank you!
        </div>
      ) : dead || expired ? (
        <div className="alert alert-error" style={{ textAlign: "center" }}>
          This payment has expired. Please create a new one. If you already paid,
          contact the merchant with order code <b className="mono">{orderCode}</b>{" "}
          and reference <b className="mono">{p.id}</b>.
        </div>
      ) : live.status === "cancelled" ? (
        <div className="alert" style={{ textAlign: "center" }}>
          <b>This payment was cancelled.</b>
          <div className="muted small" style={{ marginTop: 6 }}>
            Nothing was charged. You can close this page or start a new payment.
          </div>
          {p.cancelUrl && (
            <div style={{ marginTop: 10 }}>
              <a className="btn btn-sm" href={p.cancelUrl}>
                Return to merchant
                <Icon name="arrowUpRight" size={13} />
              </a>
            </div>
          )}
        </div>
      ) : null}

      {shouldReturn && p.successUrl && (
        <div style={{ marginTop: 12, textAlign: "center" }}>
          <a className="btn btn-primary" href={p.successUrl}>
            Return to merchant
            <Icon name="arrowUpRight" size={13} />
          </a>
          <div className="muted small" style={{ marginTop: 6 }}>
            Taking you back automatically...
          </div>
        </div>
      )}

      {txUrl && (
        <div className="checkout-foot" style={{ marginTop: 10 }}>
          <a href={txUrl} target="_blank" rel="noopener noreferrer">
            View transaction on explorer
            <Icon name="arrowUpRight" size={13} />
          </a>
        </div>
      )}

      <div
        className="checkout-foot"
        style={{ marginTop: 16, borderTop: "1px solid var(--border-soft)", paddingTop: 14 }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 7,
            flexWrap: "wrap",
          }}
        >
          <BrandMark size={24} />
          <span>
            Powered &amp; secured by{" "}
            <b style={{ color: "var(--muted)" }}>IgnisPayments</b> · {p.merchant}
          </span>
        </span>
      </div>
    </div>
  );
}