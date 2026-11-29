import { NextResponse } from "next/server";
import { destroyAdminSession, isAdminEnabled } from "@/lib/admin-auth";

// POST /api/admin/logout — clear the operator session.
export async function POST() {
  if (!isAdminEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  await destroyAdminSession();
  return NextResponse.json({ ok: true });
}
