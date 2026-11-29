import { prisma } from "./db";
import { sha256Hex } from "./crypto";

/**
 * Single API-key convention.
 *
 *   key:  igp_live_<48 hex>   -> shown ONCE at creation, never stored in plaintext
 *
 * We keep a deterministic SHA-256 of the key (`keyHash`, unique) so an incoming
 * key can be looked up in a single indexed query, plus its last 4 characters
 * (`keyLast4`) for display. Merchants authenticate with just this one key:
 *
 *   Authorization: Bearer igp_live_...
 *           or
 *   X-API-Key: igp_live_...
 */

export const API_KEY_PREFIX = "igp_live_";

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let out = "";
  for (const b of buf) out += b.toString(16).padStart(2, "0");
  return out;
}

/** Masked form safe to show in lists, e.g. `igp_live_••••9c2c`. */
export function maskApiKey(keyLast4: string): string {
  return `${API_KEY_PREFIX}••••${keyLast4}`;
}

export type NewApiKey = {
  id: string;
  label: string;
  apiKey: string; // raw — returned only at creation time
  createdAt: Date;
};

export async function createApiKey(
  merchantId: string,
  label = "Default",
): Promise<NewApiKey> {
  const apiKey = `${API_KEY_PREFIX}${randomHex(24)}`; // 48 hex chars (192-bit)
  const keyHash = sha256Hex(apiKey);
  const keyLast4 = apiKey.slice(-4);

  // Single-key policy: a merchant has exactly one API key. Creating a new one
  // replaces the old, which stops working immediately.
  await prisma.apiKey.deleteMany({ where: { merchantId } });

  const record = await prisma.apiKey.create({
    data: { merchantId, label, keyHash, keyLast4 },
  });

  return {
    id: record.id,
    label: record.label,
    apiKey,
    createdAt: record.createdAt,
  };
}

export async function listApiKeys(merchantId: string) {
  return prisma.apiKey.findMany({
    where: { merchantId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      label: true,
      keyLast4: true,
      revoked: true,
      createdAt: true,
      lastUsedAt: true,
    },
  });
}

export async function revokeApiKey(merchantId: string, keyId: string) {
  const key = await prisma.apiKey.findFirst({
    where: { id: keyId, merchantId },
  });
  if (!key) return null;
  return prisma.apiKey.update({
    where: { id: key.id },
    data: { revoked: true },
  });
}