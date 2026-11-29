"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";

type State = "idle" | "sending" | "sent" | "error";

/**
 * Shown on every dashboard page until the merchant confirms their email. The
 * API refuses to create payments (and withdrawals are refused) until then, so
 * this banner explains why and lets them resend the link.
 */
export function VerifyBanner({ email }: { email: string }) {
  const [state, setState] = useState<State>("idle");
  const [error, setError] = useState("");

  async function resend() {
    if (state === "sending") return;
    setState("sending");
    setError("");
    try {
      const res = await fetch("/api/auth/resend-verification", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setState("sent");
      } else {
        setState("error");
        setError(data.error ?? "Could not send the email. Please try again.");
      }
    } catch {
      setState("error");
      setError("Network error — please try again.");
    }
  }

  return (
    <div
      className="alert alert-error"
      style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 18 }}
    >
      <Icon name="clock" size={16} />
      <div style={{ flex: 1, minWidth: 220 }}>
        <b>Confirm your email to unlock payments.</b>{" "}
        <span className="muted small">
          We sent a verification link to <b>{email}</b>. Until you confirm it, creating
          payments and requesting withdrawals is disabled.
        </span>
        {state === "error" && (
          <div className="small" style={{ marginTop: 4 }}>
            {error}
          </div>
        )}
      </div>
      <button
        type="button"
        className="btn btn-sm"
        onClick={resend}
        disabled={state === "sending"}
      >
        {state === "sending" ? "Sending..." : state === "sent" ? "Link sent" : "Resend link"}
      </button>
    </div>
  );
}