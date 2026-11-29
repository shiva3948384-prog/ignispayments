// Merchant email verification.
//
// Flow:
//   1. signup stores a SHA-256 hash of a one-time token (24h TTL) on the
//      merchant and emails the raw token as a link;
//   2. the link opens /verify, which POSTs the token to /api/auth/verify;
//   3. a successful check flips `emailVerified` to true and clears the token.
//
// Only the hash is stored, so a database leak cannot be used to verify accounts.

import { prisma } from "./db";
import { sha256Hex } from "./crypto";
import { sendEmail } from "./email";

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

type Verifiable = { id: string; email: string; name?: string | null };

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

function appUrl(): string {
  return (process.env.APP_URL ?? "https://ignispayments.in").replace(/\/+$/, "");
}

/** Create (or replace) a verification token for a merchant. */
export async function issueVerification(
  merchant: Verifiable,
): Promise<{ token: string; url: string }> {
  const token = randomToken();
  await prisma.merchant.update({
    where: { id: merchant.id },
    data: {
      verifyTokenHash: sha256Hex(token),
      verifyTokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
    },
  });
  return { token, url: `${appUrl()}/verify?token=${token}` };
}

function renderEmail(merchant: Verifiable, url: string): { html: string; text: string } {
  const name = merchant.name?.trim() || "there";
  const text = [
    `Hi ${name},`,
    "",
    "Confirm your email address to activate payments on IgnisPayments.",
    "",
    `Verify your email: ${url}`,
    "",
    "This link expires in 24 hours. If you did not create a IgnisPayments account, you can ignore this email.",
    "",
    "Secured by IgnisPayments",
  ].join("\n");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f7f4fe;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1c1235;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f4fe;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e6ddf6;border-radius:14px;padding:32px;">
            <tr><td style="font-size:18px;font-weight:700;letter-spacing:.3px;color:#7c3aed;padding-bottom:18px;">IgnisPayments</td></tr>
            <tr><td style="font-size:22px;font-weight:700;padding-bottom:10px;">Confirm your email</td></tr>
            <tr><td style="font-size:14px;line-height:22px;color:#33294f;padding-bottom:22px;">
              Hi ${escapeHtml(name)}, confirm your email address to activate payments on your IgnisPayments account.
            </td></tr>
            <tr><td style="padding-bottom:22px;">
              <a href="${escapeHtml(url)}" style="display:inline-block;background:#7c3aed;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:9px;">Verify email</a>
            </td></tr>
            <tr><td style="font-size:12px;line-height:19px;color:#6a6285;padding-bottom:8px;">
              Or paste this link into your browser:
            </td></tr>
            <tr><td style="font-size:12px;line-height:18px;word-break:break-all;color:#6d28d9;padding-bottom:22px;">
              ${escapeHtml(url)}
            </td></tr>
            <tr><td style="font-size:12px;line-height:19px;color:#6a6285;border-top:1px solid #e6ddf6;padding-top:16px;">
              This link expires in 24 hours. If you did not create a IgnisPayments account, you can ignore this email.
            </td></tr>
            <tr><td style="font-size:12px;color:#9a92b5;padding-top:18px;">Secured by IgnisPayments</td></tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { html, text };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Send the verification email. Returns the Brevo result (never throws). */
export async function sendVerificationEmail(merchant: Verifiable, url: string) {
  const { html, text } = renderEmail(merchant, url);
  return sendEmail({
    to: merchant.email,
    subject: "Confirm your email · IgnisPayments",
    html,
    text,
  });
}

export type ConsumeResult =
  | { ok: true; merchantId: string }
  | { ok: false; reason: "invalid" | "expired" };

/** Validate and burn a verification token. */
export async function consumeVerificationToken(token: string): Promise<ConsumeResult> {
  if (typeof token !== "string" || token.length < 16) {
    return { ok: false, reason: "invalid" };
  }
  const hash = sha256Hex(token.trim());
  const merchant = await prisma.merchant.findFirst({
    where: { verifyTokenHash: hash },
    select: { id: true, verifyTokenExpiresAt: true },
  });
  if (!merchant) return { ok: false, reason: "invalid" };
  if (merchant.verifyTokenExpiresAt && merchant.verifyTokenExpiresAt.getTime() < Date.now()) {
    return { ok: false, reason: "expired" };
  }
  await prisma.merchant.update({
    where: { id: merchant.id },
    data: {
      emailVerified: true,
      verifyTokenHash: null,
      verifyTokenExpiresAt: null,
    },
  });
  return { ok: true, merchantId: merchant.id };
}