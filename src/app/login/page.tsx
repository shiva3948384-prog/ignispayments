"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/icons";
import { Captcha } from "@/components/captcha";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  function finish() {
    router.replace("/dashboard");
    router.refresh();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Guard against a double submit (the button's `disabled` prop only updates
    // on the next render).
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, captchaToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Login failed");
        // The captcha token is single-use: drop it and start a fresh challenge.
        setCaptchaToken(null);
        setCaptchaKey((k) => k + 1);
        return;
      }
      // Password accepted but a second factor is required: switch to the code
      // step without granting a session yet.
      if (data.twoFactorRequired && data.challenge) {
        setChallenge(data.challenge);
        return;
      }
      finish();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !challenge) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/2fa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge, code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Verification failed");
        return;
      }
      finish();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <div className="card auth-card">
        <Link className="brand" href="/" style={{ marginBottom: 18 }}>
          <BrandMark size={48} />
          IgnisPayments
        </Link>

        {challenge ? (
          <>
            <h1 className="card-title">Two-factor verification</h1>
            <p className="muted small" style={{ marginTop: 0, marginBottom: 20 }}>
              Enter the 6-digit code from your authenticator app, or one of your
              recovery codes.
            </p>
            <form className="stack" onSubmit={submitCode}>
              {error && (
                <div className="alert alert-error" role="alert">
                  {error}
                </div>
              )}
              <div className="field">
                <label htmlFor="login-code">Authentication code</label>
                <input
                  className="input"
                  id="login-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  autoFocus
                  required
                />
              </div>
              <button className="btn btn-primary" disabled={busy} type="submit">
                {busy ? "Verifying..." : "Verify and sign in"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setChallenge(null);
                  setCode("");
                  setError(null);
                }}
              >
                Back
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className="card-title">Welcome back</h1>
            <p className="muted small" style={{ marginTop: 0, marginBottom: 20 }}>
              Log in to your merchant dashboard.
            </p>

            <form className="stack" onSubmit={submit}>
              {error && (
                <div className="alert alert-error" role="alert">
                  {error}
                </div>
              )}

              <div className="field">
                <label htmlFor="login-email">Email</label>
                <input
                  className="input"
                  id="login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@business.com"
                  autoComplete="email"
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="login-password">Password</label>
                <input
                  className="input"
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>

              <Captcha purpose="login" onVerify={setCaptchaToken} refreshKey={captchaKey} />

              <button className="btn btn-primary" disabled={busy || !captchaToken} type="submit">
                {busy ? "Logging in..." : !captchaToken ? "Verifying you are human..." : "Log in"}
              </button>
            </form>

            <p className="muted small" style={{ marginBottom: 0, marginTop: 18 }}>
              New here? <Link href="/signup" style={{ color: "var(--accent)" }}>Create an account</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}