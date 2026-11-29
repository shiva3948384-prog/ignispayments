import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentSession } from "@/lib/session";
import { generateTotpSecret, otpauthUrl } from "@/lib/totp";

// POST /api/dashboard/2fa/setup
//
// Generates a fresh TOTP secret and stores it as *pending* (2FA stays disabled
// until a code is confirmed at /enable). Returns the otpauth URI so the client
// can render a QR code. The secret is not shown in plain list responses.
export async function POST() {
  const current = await getCurrentSession();
  if (!current) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  if (current.merchant.twoFactorEnabled) {
    return NextResponse.json(
      { error: "Two-factor authentication is already enabled." },
      { status: 409 },
    );
  }

  const secret = generateTotpSecret();
  await prisma.merchant.update({
    where: { id: current.merchant.id },
    data: { twoFactorSecret: secret, twoFactorEnabled: false },
  });

  const uri = otpauthUrl({ secretBase32: secret, account: current.merchant.email });
  return NextResponse.json({ secret, otpauthUrl: uri });
}
