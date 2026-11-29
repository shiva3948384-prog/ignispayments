"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BrandMark, Icon } from "@/components/icons";

type Phase = "verifying" | "done" | "error";

export function VerifyClient({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>("verifying");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!token) {
      setPhase("error");
      setMessage("This link is missing its verification token.");
      return;
    }
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/auth/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok) {
          setPhase("done");
        } else {
          setPhase("error");
          setMessage(data.error ?? "We could not verify this link.");
        }
      } catch {
        if (!active) return;
        setPhase("error");
        setMessage("Network error — please try again.");
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="center-screen">
      <div className="card auth-card stack" style={{ textAlign: "center" }}>
        <Link className="brand" href="/" style={{ justifyContent: "center" }}>
          <BrandMark size={56} />
          IgnisPayments
        </Link>

        {phase === "verifying" && (
          <>
            <div className="spinner" aria-hidden style={{ margin: "6px auto" }} />
            <h1 className="card-title" style={{ marginBottom: 4 }}>
              Verifying your email
            </h1>
            <p className="muted small" style={{ margin: 0 }}>
              One moment please.
            </p>
          </>
        )}

        {phase === "done" && (
          <>
            <div style={{ color: "var(--ok, #22c55e)", margin: "4px auto" }}>
              <Icon name="check" size={34} />
            </div>
            <h1 className="card-title" style={{ marginBottom: 4 }}>
              Email verified
            </h1>
            <p className="muted small" style={{ margin: 0 }}>
              Your account is active. You can now create payments.
            </p>
            <div className="stack" style={{ gap: 10, marginTop: 10 }}>
              <Link className="btn btn-primary" href="/dashboard">
                Go to dashboard
                <Icon name="arrowUpRight" size={14} />
              </Link>
              <Link className="btn btn-ghost" href="/login">
                Log in
              </Link>
            </div>
          </>
        )}

        {phase === "error" && (
          <>
            <div style={{ color: "var(--danger, #ef4444)", margin: "4px auto" }}>
              <Icon name="clock" size={34} />
            </div>
            <h1 className="card-title" style={{ marginBottom: 4 }}>
              Link not valid
            </h1>
            <p className="muted small" style={{ margin: 0 }}>
              {message}
            </p>
            <div className="stack" style={{ gap: 10, marginTop: 10 }}>
              <Link className="btn btn-primary" href="/dashboard">
                Open dashboard to resend
              </Link>
              <Link className="btn btn-ghost" href="/login">
                Log in
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}