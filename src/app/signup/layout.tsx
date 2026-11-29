import type { Metadata } from "next";

// The sign-up page is an account flow, not informational content: keep it out
// of the index (and out of the sitemap) with an explicit noindex directive.
export const metadata: Metadata = {
  title: "Create a merchant account",
  description:
    "Create a free IgnisPayments merchant account and get an API key for the crypto payment gateway.",
  robots: { index: false, follow: false },
};

export default function SignupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
