import { NextRequest, NextResponse } from "next/server";
import { prisma } from "./db";
import { sha256Hex, safeEqual } from "./crypto";
import { rateLimit, clientIp, noteStrike, strikeBlockRemaining } from "./ratelimit";
import { OverloadedError, TimeoutError } from "./resilience";
import { emailConfigured } from "./email";

// Requests allowed per minute for one API key (= one merchant account's
// credential). Override at deploy time with API_RATE_LIMIT_PER_MIN.
const API_RATE_LIMIT_PER_MIN = Number(process.env.API_RATE_LIMIT_PER_MIN) || 1200;

export type ApiAuthResult = {
  merchantId: string;
  apiKeyId: string;
  keyLast4: string;
};

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Pull the single API key out of a request's headers, if present. */
function extractApiKey(req: NextRequest): string | null {
  const auth = req.headers.get("authorization");
  if (auth) {
    const match = /^bearer\s+(.+)$/i.exec(auth.trim());
    if (match) return match[1].trim();
  }
  const header = req.headers.get("x-api-key");
  if (header) return header.trim();
  return null;
}

/**
 * Authenticate a merchant request with its single API key.
 *
 * Accepted forms:
 *   1. Authorization: Bearer igp_live_...
 *   2. X-API-Key: igp_live_...
 */
export async function authenticateApiRequest(
  req: NextRequest,
): Promise<ApiAuthResult> {
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    throw new ApiError(
      401,
      "UNAUTHENTICATED",
      "Missing API key. Send `Authorization: Bearer <key>` or an `X-API-Key` header.",
    );
  }

  // An IP already carrying strikes is refused before we even look up the key.
  const ip = clientIp(req);
  if (strikeBlockRemaining(ip) > 0) {
    throw new ApiError(429, "BLOCKED", "Too many failed attempts. Try again later.");
  }

  // Per-account request cap (one bucket per API key — the key *is* the account's
  // credential). Generous by default so a normal backend that bursts (one
  // invoice per order, batch payouts, reconciliation sweeps) is never throttled;
  // override with API_RATE_LIMIT_PER_MIN. Bucketed by the key's hash so the raw
  // key is only ever used to derive the hash.
  const keyHash = sha256Hex(apiKey);
  const rl = rateLimit(`api:${keyHash}`, API_RATE_LIMIT_PER_MIN, 60_000);
  if (!rl.allowed) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      `Too many requests. Retry in ${rl.retryAfterSec}s.`,
    );
  }

  const key = await prisma.apiKey.findUnique({
    where: { keyHash },
    include: { merchant: { select: { emailVerified: true } } },
  });
  if (!key || key.revoked || !safeEqual(keyHash, key.keyHash)) {
    noteStrike(ip, 1);
    throw new ApiError(401, "INVALID_KEY", "Invalid or revoked API key.");
  }

  // Email verification gate: a merchant must confirm their address before the
  // API will accept requests (so an unverified account cannot take payments).
  // Until Brevo is configured no verification email can be sent, so the gate
  // stays inert rather than locking everyone out; it activates automatically
  // once BREVO_API_KEY + BREVO_SENDER_EMAIL are present.
  if (emailConfigured() && !key.merchant?.emailVerified) {
    throw new ApiError(
      403,
      "EMAIL_NOT_VERIFIED",
      "Confirm your merchant email before using the API. Open the dashboard to resend the verification link.",
    );
  }

  // Best-effort usage tracking (never block the request on this).
  prisma.apiKey
    .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return {
    merchantId: key.merchantId,
    apiKeyId: key.id,
    keyLast4: key.keyLast4,
  };
}

/** Wrap a route handler with consistent JSON error handling. */
export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.status },
    );
  }
  // Overload / timeout: shed load with a 503 the client can retry, rather than
  // a 500 or a hung request that would pile up and take the process down.
  if (err instanceof OverloadedError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: 503, headers: { "Retry-After": String(err.retryAfterSec) } },
    );
  }
  if (err instanceof TimeoutError) {
    return NextResponse.json(
      { error: { code: err.code, message: "The request timed out. Please retry." } },
      { status: 503, headers: { "Retry-After": "2" } },
    );
  }
  console.error("api error", err);
  return NextResponse.json(
    { error: { code: "INTERNAL", message: "Internal server error." } },
    { status: 500 },
  );
}

export function apiHandler<T>(
  fn: (req: NextRequest) => Promise<T>,
): (req: NextRequest) => Promise<NextResponse> {
  return async (req: NextRequest) => {
    try {
      const result = await fn(req);
      return NextResponse.json(result as object);
    } catch (err) {
      return toErrorResponse(err);
    }
  };
}
