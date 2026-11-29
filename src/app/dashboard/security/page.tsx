"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { Loader } from "@/components/loader";

type SessionRow = {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
};

type EventRow = {
  id: string;
  type: string;
  detail: string | null;
  userAgent: string | null;
  createdAt: string;
};

type TwoFactorState = {
  enabled: boolean;
  pending: boolean;
  recoveryCodesRemaining: number;
};

const EVENT_LABELS: Record<string, string> = {
  "login.success": "Signed in",
  "login.failed": "Failed sign-in attempt",
  "login.twofactor_required": "Two-factor challenge issued",
  "login.twofactor_success": "Signed in with two-factor",
  "login.twofactor_failed": "Failed two-factor attempt",
  logout: "Signed out",
  "session.revoked": "Session revoked",
  "session.revoked_all": "All sessions revoked",
  "password.changed": "Password changed",
  "twofactor.enabled": "Two-factor authentication enabled",
  "twofactor.disabled": "Two-factor authentication disabled",
  "twofactor.recovery_used": "Recovery code used",
  "account.email_verified": "Email verified",
};

function when(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export default function SecurityPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [tfa, setTfa] = useState<TwoFactorState>({ enabled: false, pending: false, recoveryCodesRemaining: 0 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 2FA setup state
  const [setupUri, setSetupUri] = useState<string | null>(null);
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  // password change
  const [curPassword, setCurPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  // disable 2FA
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sessRes, evRes, tfaRes] = await Promise.all([
        fetch("/api/dashboard/sessions"),
        fetch("/api/dashboard/security"),
        fetch("/api/dashboard/2fa"),
      ]);
      if (sessRes.status === 401) {
        router.replace("/login");
        return;
      }
      const sess = await sessRes.json().catch(() => ({}));
      const ev = await evRes.json().catch(() => ({}));
      const t = await tfaRes.json().catch(() => ({}));
      setCurrentSessionId(sess.currentSessionId ?? null);
      setSessions(sess.sessions ?? []);
      setEvents(ev.events ?? []);
      setTfa({
        enabled: Boolean(t.enabled),
        pending: Boolean(t.pending),
        recoveryCodesRemaining: Number(t.recoveryCodesRemaining ?? 0),
      });
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  async function revoke(sessionId: string) {
    if (!confirm("Sign out this device?")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not revoke the session.");
        return;
      }
      if (data.signedOut) {
        router.replace("/login");
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function revokeAll() {
    if (!confirm("Sign out of every device, including this one?")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke-all" }),
      });
      if (res.ok) {
        router.replace("/login");
        return;
      }
      setError("Could not sign out everywhere.");
    } finally {
      setBusy(false);
    }
  }

  async function startSetup() {
    setBusy(true);
    setError(null);
    setRecoveryCodes(null);
    try {
      const res = await fetch("/api/dashboard/2fa/setup", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not start setup.");
        return;
      }
      setSetupSecret(data.secret ?? null);
      setSetupUri(data.otpauthUrl ?? null);
      const dataUrl = await QRCode.toDataURL(data.otpauthUrl, { margin: 1, width: 220 });
      setQr(dataUrl);
    } finally {
      setBusy(false);
    }
  }

  async function enableTwoFactor() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/2fa/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not enable two-factor authentication.");
        return;
      }
      setRecoveryCodes(data.recoveryCodes ?? []);
      setSetupUri(null);
      setSetupSecret(null);
      setQr(null);
      setCode("");
      setNotice("Two-factor authentication is on.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function disableTwoFactor(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/2fa", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: disablePassword, code: disableCode || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not disable two-factor authentication.");
        return;
      }
      // Disabling invalidates all sessions, including this one.
      router.replace("/login");
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/dashboard/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: curPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not change the password.");
        return;
      }
      // Password change signs out every session, including this one.
      router.replace("/login");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="card">
        <Loader block label="Loading security settings" />
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div>
        <h1 className="page-title">Security</h1>
        <p className="muted small" style={{ margin: "6px 0 0" }}>
          Manage your password, two-factor authentication, active sessions and
          recent account activity.
        </p>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-ok">{notice}</div>}

      {/* Two-factor */}
      <section className="card stack" style={{ gap: 16 }}>
        <div className="between" style={{ alignItems: "center" }}>
          <div className="stack" style={{ gap: 4 }}>
            <h2 className="card-title" style={{ margin: 0 }}>Two-factor authentication</h2>
            <p className="muted small" style={{ margin: 0 }}>
              A time-based code from an authenticator app protects sign-in even if
              your password is compromised.
            </p>
          </div>
          <span className={tfa.enabled ? "badge badge-live" : "badge"}>
            {tfa.enabled ? "On" : "Off"}
          </span>
        </div>

        {tfa.enabled ? (
          <div className="stack" style={{ gap: 12 }}>
            <p className="muted small" style={{ margin: 0 }}>
              {tfa.recoveryCodesRemaining} recovery code
              {tfa.recoveryCodesRemaining === 1 ? "" : "s"} remaining.
            </p>
            <form className="stack" style={{ gap: 10 }} onSubmit={disableTwoFactor}>
              <div className="field">
                <label htmlFor="tfa-off-password">Password</label>
                <input
                  className="input"
                  id="tfa-off-password"
                  type="password"
                  autoComplete="current-password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="tfa-off-code">Current code or recovery code</label>
                <input
                  className="input"
                  id="tfa-off-code"
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  placeholder="123456"
                  required
                />
              </div>
              <button className="btn btn-ghost" type="submit" disabled={busy}>
                Turn off two-factor
              </button>
            </form>
          </div>
        ) : recoveryCodes ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="alert alert-warn">
              Save these recovery codes somewhere safe. Each can be used once and
              they will not be shown again.
            </div>
            <div className="code" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 6 }}>
              {recoveryCodes.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
            <button className="btn btn-sm" onClick={() => setRecoveryCodes(null)} style={{ alignSelf: "flex-start" }}>
              I have saved them
            </button>
          </div>
        ) : setupUri ? (
          <div className="stack" style={{ gap: 12 }}>
            <p className="muted small" style={{ margin: 0 }}>
              Scan this with your authenticator app, then enter the 6-digit code it
              shows.
            </p>
            {qr && <img src={qr} alt="Two-factor QR code" width={220} height={220} />}
            <p className="muted small" style={{ margin: 0, wordBreak: "break-all" }}>
              Can&apos;t scan? Enter this key manually: <strong>{setupSecret}</strong>
            </p>
            <div className="field">
              <label htmlFor="tfa-on-code">6-digit code</label>
              <input
                className="input"
                id="tfa-on-code"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                required
              />
            </div>
            <div className="row">
              <button className="btn btn-primary" onClick={enableTwoFactor} disabled={busy || code.length < 6}>
                {busy ? "Verifying..." : "Enable two-factor"}
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSetupUri(null);
                  setSetupSecret(null);
                  setQr(null);
                  setCode("");
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button className="btn btn-primary" onClick={startSetup} disabled={busy} style={{ alignSelf: "flex-start" }}>
            {busy ? "Working..." : "Set up two-factor"}
          </button>
        )}
      </section>

      {/* Password */}
      <section className="card stack" style={{ gap: 16 }}>
        <h2 className="card-title" style={{ margin: 0 }}>Password</h2>
        <form className="stack" style={{ gap: 12 }} onSubmit={changePassword}>
          <div className="field">
            <label htmlFor="pw-current">Current password</label>
            <input
              className="input"
              id="pw-current"
              type="password"
              autoComplete="current-password"
              value={curPassword}
              onChange={(e) => setCurPassword(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="pw-new">New password</label>
            <input
              className="input"
              id="pw-new"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={8}
              required
            />
          </div>
          <div className="alert alert-warn" style={{ margin: 0 }}>
            Changing your password signs you out of every device, including this one.
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy} style={{ alignSelf: "flex-start" }}>
            Update password
          </button>
        </form>
      </section>

      {/* Sessions */}
      <section className="card stack" style={{ gap: 16 }}>
        <div className="between" style={{ alignItems: "center" }}>
          <h2 className="card-title" style={{ margin: 0 }}>Active sessions</h2>
          <button className="btn btn-ghost btn-sm" onClick={revokeAll} disabled={busy}>
            Sign out everywhere
          </button>
        </div>
        {sessions.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>No active sessions found.</p>
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {sessions.map((s) => (
              <div key={s.id} className="between" style={{ gap: 12, alignItems: "center" }}>
                <div className="stack" style={{ gap: 2 }}>
                  <span className="small">
                    {s.userAgent ? s.userAgent.slice(0, 70) : "Unknown device"}
                    {s.id === currentSessionId && <span className="badge badge-live" style={{ marginLeft: 8 }}>This device</span>}
                  </span>
                  <span className="muted small">
                    Started {when(s.createdAt)} · last active {when(s.lastSeenAt)}
                  </span>
                </div>
                {s.id !== currentSessionId && (
                  <button className="btn btn-ghost btn-sm" onClick={() => revoke(s.id)} disabled={busy}>
                    Sign out
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Activity */}
      <section className="card stack" style={{ gap: 16 }}>
        <h2 className="card-title" style={{ margin: 0 }}>Security activity</h2>
        {events.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>No activity recorded yet.</p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {events.map((e) => (
              <div key={e.id} className="between" style={{ gap: 12, alignItems: "baseline" }}>
                <span className="small">
                  {EVENT_LABELS[e.type] ?? e.type}
                  {e.detail ? <span className="muted"> · {e.detail}</span> : null}
                </span>
                <span className="muted small" style={{ whiteSpace: "nowrap" }}>{when(e.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}