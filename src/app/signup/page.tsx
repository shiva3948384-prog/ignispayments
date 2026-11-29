"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandMark, Icon } from "@/components/icons";
import { Captcha } from "@/components/captcha";

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ apiKey: string } | null>(null);
  const [verificationSent, setVerificationSent] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Guard against a double submit (the button's `disabled` prop only updates
    // on the next render).
    if (busy || !captchaToken) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name, captchaToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Signup failed");
        // The captcha token is single-use: drop it and start a fresh challenge.
        setCaptchaToken(null);
        setCaptchaKey((k) => k + 1);
        return;
      }
      // The account exists even if the key could not be generated; the success
      // screen handles a missing key gracefully.
      setSecret({ apiKey: data.firstApiKey?.apiKey ?? "" });
      setVerificationSent(Boolean(data.emailVerificationSent));
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (secret) {
    return (
      <div className="center-screen">
        <div className="card auth-card stack">
          <div>
            <h1 className="card-title">Account created</h1>
            <p className="muted small" style={{ margin: 0 }}>
              Here is your API key. It is <b>shown only once</b> — copy it now and
              store it safely.
            </p>
          </div>

          <div
            className={verificationSent ? "alert alert-ok" : "alert alert-error"}
            role={verificationSent ? "status" : "alert"}
          >
            <Icon name={verificationSent ? "check" : "clock"} size={16} />
            {verificationSent ? (
              <span>
                We emailed a verification link to <b>{email}</b>. Confirm it to
                unlock payments and withdrawals.
              </span>
            ) : (
              <span>
                We could not send the verification email right now. Open the
                dashboard and use <b>Resend link</b> to try again.
              </span>
            )}
          </div>

          {secret.apiKey ? (
            <>
              <div className="stack" style={{ gap: 8 }}>
                <span className="muted small">API key</span>
                <div className="code">{secret.apiKey}</div>
              </div>

              <button
                type="button"
                className="btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(secret.apiKey);
                    setCopied(true);
                    setCopyError(null);
                  } catch {
                    setCopyError(
                      "Could not copy automatically — select the key and copy it.",
                    );
                  }
                }}
              >
                {copied ? (
                  <>
                    <Icon name="check" size={16} /> Copied
                  </>
                ) : (
                  "Copy API key"
                )}
              </button>
            </>
          ) : (
            <div className="alert alert-warn">
              Your account is ready, but the API key could not be generated
              automatically. Open the dashboard and create one from{" "}
              <b>API keys</b>.
            </div>
          )}

          {copyError && (
            <div className="alert alert-error" role="alert">
              {copyError}
            </div>
          )}

          <button type="button" className="btn btn-primary" onClick={() => router.push("/dashboard")}>
            Go to dashboard
            <Icon name="arrowUpRight" size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="center-screen">
      <div className="card auth-card">
        <Link className="brand" href="/" style={{ marginBottom: 18 }}>
          <BrandMark size={48} />
          IgnisPayments
        </Link>
        <h1 className="card-title">Create merchant account</h1>
        <p className="muted small" style={{ marginTop: 0, marginBottom: 20 }}>
          Get your API key and start accepting crypto.
        </p>

        <form className="stack" onSubmit={submit}>
          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <div className="field">
            <label htmlFor="signup-name">Store / business name</label>
            <input
              className="input"
              id="signup-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme Store"
              required
              minLength={2}
              maxLength={80}
              autoComplete="organization"
            />
          </div>

          <div className="field">
            <label htmlFor="signup-email">Email</label>
            <input
              className="input"
              id="signup-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@business.com"
              autoComplete="email"
              required
            />
          </div>

          <div className="field">
            <label htmlFor="signup-password">Password</label>
            <input
              className="input"
              id="signup-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              required
              minLength={8}
              autoComplete="new-password"
            />
          </div>

          <Captcha purpose="signup" onVerify={setCaptchaToken} refreshKey={captchaKey} />

          <button className="btn btn-primary" disabled={busy || !captchaToken} type="submit">
            {busy ? "Creating…" : !captchaToken ? "Verifying you are human…" : "Create account"}
          </button>
        </form>

        <p className="muted small" style={{ marginBottom: 0, marginTop: 18 }}>
          Already have an account? <Link href="/login" style={{ color: "var(--accent)" }}>Log in</Link>
        </p>
      </div>
    </div>
  );
}
