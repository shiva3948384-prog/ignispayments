import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { BgDecor } from "@/components/bg-decor";
import { JsonLd } from "@/components/json-ld";
import { SITE, SITE_URL, siteSchema } from "@/lib/seo";

// Self-hosted (via next/font) so every device — Android, iOS, in-app webviews —
// renders the same crisp UI font instead of an unpredictable system fallback.
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

/**
 * Site-wide <head>. Everything search engines, social crawlers and the browser
 * chrome read lives here: canonical base, the title template, the Open Graph /
 * Twitter cards, the favicon set and the web-app manifest.
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "IgnisPayments — Crypto Payment Gateway | USDT & 18 Coins",
    template: `%s · ${SITE.name}`,
  },
  description: SITE.description,
  applicationName: SITE.name,
  keywords: [...SITE.keywords],
  authors: [{ name: SITE.name, url: SITE_URL }],
  creator: SITE.name,
  publisher: SITE.name,
  category: "technology",
  classification: "Crypto payment gateway",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    siteName: SITE.name,
    title: "IgnisPayments — Accept 18 coins, settle in USDT",
    description: SITE.description,
    url: SITE_URL,
    locale: SITE.locale,
    images: [
      { url: SITE.ogImage, width: 1200, height: 630, alt: SITE.ogImageAlt },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "IgnisPayments — Accept 18 coins, settle in USDT",
    description: SITE.shortDescription,
    images: [SITE.ogImage],
  },
  icons: {
    icon: [
      { url: "/favicon-v3.ico", sizes: "any" },
      { url: "/brand/v3/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    shortcut: "/favicon-v3.ico",
    apple: [{ url: "/apple-touch-icon-v3.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.webmanifest",
  formatDetection: { telephone: false, email: false, address: false },
};

// Explicit viewport so every mobile browser (including in-app webviews) renders
// at device width instead of falling back to a 980px "desktop" canvas.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

// Site-wide structured data: tells search engines who the brand is and which
// URL is its homepage. Page-specific schema (FAQ, breadcrumbs, articles) lives
// on those pages.
const SITE_SCHEMA = siteSchema();

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <BgDecor />
        <JsonLd data={SITE_SCHEMA} />
        {children}
      </body>
    </html>
  );
}
