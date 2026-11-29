"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoutButton } from "./logout-button";
import { BrandMark, Icon, type IconName } from "@/components/icons";

const LINKS: { href: string; label: string; icon: IconName }[] = [
  { href: "/dashboard", label: "Overview", icon: "grid" },
  { href: "/dashboard/payments", label: "Payments", icon: "receipt" },
  { href: "/dashboard/refunds", label: "Refunds", icon: "sweep" },
  { href: "/dashboard/wallets", label: "Wallets", icon: "wallet" },
  { href: "/dashboard/sweep", label: "Instant Withdrawals", icon: "sweep" },
  { href: "/dashboard/webhooks", label: "Webhooks", icon: "webhook" },
  { href: "/dashboard/api-keys", label: "API key", icon: "key" },
  { href: "/dashboard/security", label: "Security", icon: "lock" },
];

export function SideNav({
  name,
  email,
}: {
  name?: string | null;
  email?: string | null;
}) {
  const pathname = usePathname();
  const initial = (name?.trim()?.[0] ?? email?.[0] ?? "?").toUpperCase();

  return (
    <aside className="side">
      <Link className="brand" href="/dashboard">
        <BrandMark size={40} />
        IgnisPayments
      </Link>

      <Link className="side-store" href="/dashboard/api-keys" title={email ?? undefined}>
        <span className="side-store-avatar" aria-hidden>
          {initial}
        </span>
        <span className="side-store-meta">
          <span className="side-store-name">{name?.trim() || "Your store"}</span>
          <span className="side-store-email">{email}</span>
        </span>
      </Link>

      <div className="side-group">
        <span className="side-group-label">Manage</span>
        {LINKS.map((l) => (
          <Link
            key={l.href}
            className={`side-link${pathname === l.href ? " active" : ""}`}
            href={l.href}
          >
            <Icon name={l.icon} size={17} />
            {l.label}
          </Link>
        ))}
      </div>

      <div className="side-group">
        <span className="side-group-label">Resources</span>
        <Link className="side-link" href="/docs">
          <Icon name="code" size={17} />
          API Docs
          <Icon name="arrowUpRight" size={14} className="side-ext" />
        </Link>
      </div>

      <div className="side-foot">
        <LogoutButton />
      </div>
    </aside>
  );
}
