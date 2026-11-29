// New-login security notification.
//
// Sent after a successful authentication when email is configured. It is
// deliberately informational: it carries the time, the client IP *masked*, and a
// coarse device string. It never includes the password, session id, or any
// token. When email is not configured the call is a no-op (the event is still
// recorded in the in-app security history).

import { sendEmail } from "./email";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Show only the network portion of an IP so the email never leaks a full address. */
export function maskIp(ip: string | null | undefined): string {
  if (!ip) return "unknown";
  if (ip.includes(":")) {
    // IPv6 — keep the first two groups.
    const groups = ip.split(":").filter(Boolean);
    return groups.slice(0, 2).join(":") + "::…";
  }
  const parts = ip.split(".");
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`;
  return "unknown";
}

function deviceFromUserAgent(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const s = ua.toLowerCase();
  const os = s.includes("windows")
    ? "Windows"
    : s.includes("android")
      ? "Android"
      : s.includes("iphone") || s.includes("ipad") || s.includes("ios")
        ? "iOS"
        : s.includes("mac os") || s.includes("macintosh")
          ? "macOS"
          : s.includes("linux")
            ? "Linux"
            : "Unknown OS";
  const browser = s.includes("edg/")
    ? "Edge"
    : s.includes("chrome/")
      ? "Chrome"
      : s.includes("firefox/")
        ? "Firefox"
        : s.includes("safari/")
          ? "Safari"
          : "Browser";
  return `${browser} on ${os}`;
}

export async function sendLoginNotification(input: {
  to: string;
  name?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  const name = input.name?.trim() || "there";
  const device = deviceFromUserAgent(input.userAgent);
  const when = new Date().toUTCString();
  const where = maskIp(input.ip);

  const text = [
    `Hi ${name},`,
    "",
    "A new sign-in to your IgnisPayments account was detected:",
    `  Time:   ${when}`,
    `  Device: ${device}`,
    `  IP:     ${where}`,
    "",
    "If this was you, no action is needed. If you do not recognise it, change your password and revoke all sessions from Dashboard → Security.",
    "",
    "Secured by IgnisPayments",
  ].join("\n");

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f7f4fe;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1c1235;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f4fe;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e6ddf6;border-radius:14px;padding:32px;">
        <tr><td style="font-size:18px;font-weight:700;color:#7c3aed;padding-bottom:18px;">IgnisPayments</td></tr>
        <tr><td style="font-size:22px;font-weight:700;padding-bottom:10px;">New sign-in detected</td></tr>
        <tr><td style="font-size:14px;line-height:22px;color:#33294f;padding-bottom:18px;">
          Hi ${escapeHtml(name)}, a new sign-in to your account was just detected.
        </td></tr>
        <tr><td style="padding-bottom:18px;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:13px;color:#33294f;">
            <tr><td style="padding:6px 0;color:#6a6285;">Time</td><td style="padding:6px 0;">${escapeHtml(when)}</td></tr>
            <tr><td style="padding:6px 0;color:#6a6285;">Device</td><td style="padding:6px 0;">${escapeHtml(device)}</td></tr>
            <tr><td style="padding:6px 0;color:#6a6285;">IP</td><td style="padding:6px 0;">${escapeHtml(where)}</td></tr>
          </table>
        </td></tr>
        <tr><td style="font-size:12px;line-height:19px;color:#6a6285;border-top:1px solid #e6ddf6;padding-top:16px;">
          If this was not you, change your password and revoke all sessions from Dashboard → Security.
        </td></tr>
        <tr><td style="font-size:12px;color:#9a92b5;padding-top:18px;">Secured by IgnisPayments</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  await sendEmail({
    to: input.to,
    subject: "New sign-in to your IgnisPayments account",
    html,
    text,
  }).catch(() => {
    /* notification is best-effort; never block login */
  });
}
