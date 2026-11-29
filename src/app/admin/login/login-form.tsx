"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Captcha } from "@/components/captcha";

export function AdminLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password, captchaToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Sign-in failed");
        setCaptchaKey((k) => k + 1);
        return;
      }
      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack" style={{ gap: 14 }} onSubmit={submit}>
      <div className="stack" style={{ gap: 8 }}>
        <label className="muted small" htmlFor="admin-email">
          Operator email
        </label>
        <input
          id="admin-email"
          className="input"
          type="email"
          autoComplete="username"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoFocus
          spellCheck={false}
        />
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <label className="muted small" htmlFor="admin-password">
          Admin password
        </label>
        <input
          id="admin-password"
          className="input"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      {error && <div className="alert alert-error small">{error}</div>}
      <Captcha purpose="admin" onVerify={setCaptchaToken} refreshKey={captchaKey} />
      <button
        className="btn btn-primary"
        type="submit"
        disabled={busy || !email.trim() || !password || !captchaToken}
      >
        {busy ? "Signing in..." : !captchaToken ? "Verifying you are human..." : "Sign in"}
      </button>
    </form>
  );
}