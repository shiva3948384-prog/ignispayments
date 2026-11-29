import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentMerchant } from "@/lib/session";
import { emailConfigured } from "@/lib/email";
import { SideNav } from "./side-nav";
import { VerifyBanner } from "./verify-banner";

// The whole merchant dashboard is private account data: never indexable.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const merchant = await getCurrentMerchant();
  if (!merchant) redirect("/login");

  return (
    <div className="dash">
      <SideNav name={merchant.name} email={merchant.email} />
      <main className="dash-main">
        {!merchant.emailVerified && emailConfigured() && (
          <VerifyBanner email={merchant.email} />
        )}
        {children}
      </main>
    </div>
  );
}