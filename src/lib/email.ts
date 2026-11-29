// Transactional email.
//
// Supports two providers, chosen automatically from the environment:
//
//   * Resend  — preferred. Clean, standard DNS (DKIM/SPF) so the From domain is
//               your own (e.g. no-reply@ignispayments.in).
//                 RESEND_API_KEY
//                 RESEND_SENDER_EMAIL   (a verified domain sender)
//                 RESEND_SENDER_NAME    (optional display name)
//
//   * Brevo   — fallback. Free plan rewrites the From domain to a shared
//               `<account>.brevosend.com` unless the domain is fully
//               authenticated, so it is only useful when a domain is verified.
//                 BREVO_API_KEY
//                 BREVO_SENDER_EMAIL
//                 BREVO_SENDER_NAME     (optional)
//
// A missing key never throws: signup still succeeds and the merchant can resend.

export type SendResult = { ok: boolean; skipped?: boolean; error?: string };

export function resolveSender(): { email: string; name: string } | null {
  const email =
    process.env.RESEND_SENDER_EMAIL?.trim() ||
    process.env.BREVO_SENDER_EMAIL?.trim() ||
    "";
  if (!email) return null;
  const name =
    process.env.RESEND_SENDER_NAME?.trim() ||
    process.env.BREVO_SENDER_NAME?.trim() ||
    "IgnisPayments";
  return { email, name };
}

export function emailConfigured(): boolean {
  return Boolean(
    (process.env.RESEND_API_KEY?.trim() || process.env.BREVO_API_KEY?.trim()) &&
      resolveSender(),
  );
}

async function sendViaResend(
  apiKey: string,
  to: string,
  subject: string,
  html: string,
  text: string,
): Promise<SendResult> {
  const sender = resolveSender();
  if (!sender) return { ok: false, skipped: true };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: `${sender.name} <${sender.email}>`,
      to: [to],
      subject,
      html,
      text,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("email: Resend send failed", res.status, detail.slice(0, 300));
    return { ok: false, error: `Resend ${res.status}` };
  }
  return { ok: true };
}

async function sendViaBrevo(
  apiKey: string,
  to: string,
  subject: string,
  html: string,
  text: string,
): Promise<SendResult> {
  const sender = resolveSender();
  if (!sender) return { ok: false, skipped: true };
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: sender.name, email: sender.email },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("email: Brevo send failed", res.status, detail.slice(0, 300));
    return { ok: false, error: `Brevo ${res.status}` };
  }
  return { ok: true };
}

export async function sendEmail(args: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<SendResult> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const brevoKey = process.env.BREVO_API_KEY?.trim();

  if (!resendKey && !brevoKey) {
    console.warn("email: no RESEND_API_KEY / BREVO_API_KEY — skipping send");
    return { ok: false, skipped: true };
  }
  if (!resolveSender()) {
    console.warn("email: no sender email configured — skipping send");
    return { ok: false, skipped: true };
  }

  try {
    // Prefer Resend when configured; it keeps the From on our own domain.
    if (resendKey) {
      return await sendViaResend(resendKey, args.to, args.subject, args.html, args.text);
    }
    return await sendViaBrevo(brevoKey as string, args.to, args.subject, args.html, args.text);
  } catch (err) {
    console.error("email: send error", (err as Error).message);
    return { ok: false, error: (err as Error).message };
  }
}