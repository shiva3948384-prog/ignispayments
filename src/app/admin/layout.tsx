import Link from "next/link";
import { notFound } from "next/navigation";
import { isAdmin, isAdminEnabled } from "@/lib/admin-auth";
import { BrandMark } from "@/components/icons";
import { AdminLogout } from "./logout-button";

// Admin layout:
//  - the whole /admin surface 404s unless ADMIN_PASSWORD is configured;
//  - the nav + logout controls only appear once authenticated.
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isAdminEnabled()) notFound();
  const authed = await isAdmin();

  return (
    <div className="admin-shell">
      <main className="admin-main">
        <div className="between" style={{ marginBottom: 24 }}>
          <div className="row" style={{ gap: 12 }}>
            <BrandMark size={44} />
            <div>
              <div style={{ fontWeight: 760, fontSize: 18 }}>IgnisPayments Admin</div>
              <div className="muted small">Self-hosted gateway console</div>
            </div>
          </div>
          {authed ? (
            <div className="row wrap" style={{ gap: 8, justifyContent: "flex-end" }}>
              <Link className="btn btn-sm" href="/admin">
                Overview
              </Link>
              <Link className="btn btn-sm" href="/admin/blog">
                Blog
              </Link>
              <AdminLogout />
            </div>
          ) : null}
        </div>
        {children}
      </main>
    </div>
  );
}