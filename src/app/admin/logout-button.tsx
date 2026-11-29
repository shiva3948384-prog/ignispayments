"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function AdminLogout() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logout() {
    setBusy(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
    } catch {
      /* ignore — we still navigate away */
    }
    router.replace("/admin/login");
    router.refresh();
  }

  return (
    <button className="btn btn-sm" onClick={logout} disabled={busy}>
      {busy ? "…" : "Sign out"}
    </button>
  );
}
