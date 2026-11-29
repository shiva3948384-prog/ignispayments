// Append-only security audit trail for a merchant account.
//
// Records *events*, never secrets: the IP is stored only as a SHA-256 hash, the
// user agent is truncated/sanitised, and `detail` is a short human-readable
// string. No password, token, session id or key is ever written here.

import { prisma } from "./db";
import { sha256Hex } from "./crypto";

export type SecurityEventType =
  | "login.success"
  | "login.failed"
  | "login.twofactor_required"
  | "login.twofactor_success"
  | "login.twofactor_failed"
  | "logout"
  | "session.revoked"
  | "session.revoked_all"
  | "password.changed"
  | "twofactor.enabled"
  | "twofactor.disabled"
  | "twofactor.recovery_used"
  | "account.email_verified";

type RecordInput = {
  merchantId: string;
  type: SecurityEventType;
  ip?: string | null;
  userAgent?: string | null;
  detail?: string | null;
};

function cleanUserAgent(ua: string | null | undefined): string | null {
  if (!ua) return null;
  return ua.replace(/[\r\n\t]/g, " ").slice(0, 300);
}

/**
 * Persist a security event. Best-effort: an audit-log failure must never block
 * the authentication action itself, so errors are swallowed after a log line.
 */
export async function recordSecurityEvent(input: RecordInput): Promise<void> {
  try {
    await prisma.securityEvent.create({
      data: {
        merchantId: input.merchantId,
        type: input.type,
        ipHash: input.ip ? sha256Hex(input.ip) : null,
        userAgent: cleanUserAgent(input.userAgent),
        detail: input.detail?.slice(0, 500) ?? null,
      },
    });
  } catch (err) {
    console.error("[security-event] write failed:", (err as Error).message);
  }
}

/** Recent events for the account, newest first. Never includes secrets. */
export async function listSecurityEvents(merchantId: string, take = 50) {
  return prisma.securityEvent.findMany({
    where: { merchantId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      type: true,
      ipHash: true,
      userAgent: true,
      detail: true,
      createdAt: true,
    },
  });
}