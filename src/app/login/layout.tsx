import type { Metadata } from "next";

// The sign-in page is an account flow, not informational content: keep it out
// of the index (and out of the sitemap) with an explicit noindex directive.
export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your IgnisPayments merchant dashboard.",
  robots: { index: false, follow: false },
};

export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
