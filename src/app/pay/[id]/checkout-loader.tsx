"use client";

import { useEffect, useState } from "react";

import {
  CheckoutClient,
  type CheckoutView,
  type NetworkOption,
} from "./checkout-client";

type ViewPayload = {
  payment_id: string;
  merchant: string;
  expires_at: string;
  server_now: string;
  success_url: string | null;
  cancel_url: string | null;
  partially_paid_url: string | null;
  description: string | null;
  order_id: string | null;
  networks: NetworkOption[];
  initial: CheckoutView;
};

export function CheckoutLoader({ id }: { id: string }) {
  const [data, setData] = useState<ViewPayload | null>(null);
  const [state, setState] = useState<"loading" | "missing" | "error">("loading");

  useEffect(() => {
    let active = true;
    fetch(`/api/pay/${id}/view`, { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 404) {
          setState("missing");
          return;
        }
        if (!res.ok) {
          setState("error");
          return;
        }
        const json = (await res.json()) as ViewPayload;
        if (active) setData(json);
      })
      .catch(() => {
        if (active) setState("error");
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (state === "missing") {
    return (
      <div className="checkout-card">
        <h2 style={{ marginTop: 0 }}>Payment not found</h2>
        <p className="muted small">
          This checkout link is invalid or has expired. Ask the merchant for a
          new link.
        </p>
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="checkout-card">
        <h2 style={{ marginTop: 0 }}>Checkout could not load</h2>
        <p className="muted small">
          Please refresh the page. If it keeps failing, contact the merchant.
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="checkout-card">
        <div className="row" style={{ gap: 10, alignItems: "center" }}>
          <span className="spinner" aria-hidden />
          <span className="muted small">Loading checkout…</span>
        </div>
      </div>
    );
  }

  return (
    <CheckoutClient
      id={data.payment_id}
      merchant={data.merchant}
      expiresAt={data.expires_at}
      serverNow={data.server_now}
      successUrl={data.success_url}
      cancelUrl={data.cancel_url}
      partiallyPaidUrl={data.partially_paid_url}
      description={data.description}
      orderId={data.order_id}
      initial={data.initial}
      networks={data.networks}
    />
  );
}
