import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentMerchant } from "@/lib/session";
import { createApiKey, listApiKeys, revokeApiKey } from "@/lib/apikeys";

// GET /api/keys -> list keys for the logged-in merchant
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  const keys = await listApiKeys(merchant.id);
  return NextResponse.json({ keys });
}

const CreateBody = z.object({ label: z.string().trim().max(40).optional() });

// POST /api/keys -> create (or rotate) the merchant's single API key
export async function POST(req: NextRequest) {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  let json: unknown = {};
  try {
    json = await req.json();
  } catch {
    /* empty body is fine */
  }
  const parsed = CreateBody.safeParse(json);
  const label = parsed.success && parsed.data.label ? parsed.data.label : "Default";

  const key = await createApiKey(merchant.id, label);
  return NextResponse.json({
    ok: true,
    key: {
      id: key.id,
      label: key.label,
      // Raw key is returned ONLY here and never stored in plaintext.
      apiKey: key.apiKey,
      createdAt: key.createdAt,
    },
  });
}

const DeleteBody = z.object({ id: z.string().min(1) });

// DELETE /api/keys -> revoke a key by id
export async function DELETE(req: NextRequest) {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = DeleteBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Key id required" }, { status: 400 });
  }
  const revoked = await revokeApiKey(merchant.id, parsed.data.id);
  if (!revoked) {
    return NextResponse.json({ error: "Key not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
