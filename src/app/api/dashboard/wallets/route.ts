import { NextResponse } from "next/server";
import { getCurrentMerchant } from "@/lib/session";
import { CURRENCIES } from "@/lib/currencies";
import { deriveAddress } from "@/lib/wallet";

// Session-authenticated: returns the index-0 deposit address per coin as a
// reference. Real invoices derive their own address at increasing indices.
// Only PUBLIC addresses are returned — never private keys.
export async function GET() {
  const merchant = await getCurrentMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const wallets = CURRENCIES.map((c) => {
    try {
      const d = deriveAddress(c, 0);
      return {
        id: c.id,
        symbol: c.symbol,
        name: c.name,
        network: c.network,
        logo: c.logo,
        address: d.address,
        path: d.path,
        error: null,
      };
    } catch (e) {
      return {
        id: c.id,
        symbol: c.symbol,
        name: c.name,
        network: c.network,
        logo: c.logo,
        address: null,
        path: null,
        error: (e as Error).message,
      };
    }
  });

  return NextResponse.json({ wallets });
}