import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/admin-auth";
import { AdminLoginForm } from "./login-form";

export const metadata = { title: "IgnisPayments Admin · Sign in", robots: { index: false } };

export default async function AdminLoginPage() {
  if (await isAdmin()) redirect("/admin");

  return (
    <div style={{ maxWidth: 420, margin: "40px auto 0" }}>
      <h1 className="page-title">Operator sign-in</h1>
      <p className="muted small" style={{ margin: "6px 0 22px", lineHeight: 1.6 }}>
        This console is for the gateway operator. Sign in with the operator
        email and the <code className="mono">ADMIN_PASSWORD</code> configured on
        the server.
      </p>
      <AdminLoginForm />
    </div>
  );
}
