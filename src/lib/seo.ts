// One source of truth for everything search engines and social crawlers read:
// the canonical URL, the brand description, the social card and the public
// routes that belong in the sitemap. Keeping it here means the <head> tags,
// robots.txt and sitemap.xml can never drift apart.

export const SITE_URL = "https://ignispayments.in";

/**
 * Stable content date used as the sitemap `lastModified` for pages that have no
 * per-record timestamp. We deliberately do NOT emit `new Date()` here: a
 * "changed just now" timestamp on every request is a fake freshness signal and
 * teaches crawlers to distrust the sitemap.
 */
export const CONTENT_DATE = "2026-11-28";

export const SITE = {
  name: "IgnisPayments",
  url: SITE_URL,
  tagline: "One API. Any coin in.",
  shortDescription:
    "Accept 18 cryptocurrencies through one API and settle in USDT-BEP20.",
  description:
    "IgnisPayments is a crypto payment gateway: accept 18 cryptocurrencies via one API and settle every payment in USDT-BEP20 for a flat $0.01 fee.",
  ogImage: "/brand/v3/og.jpg",
  ogImageAlt: "IgnisPayments — One API. Any coin in.",
  locale: "en_US",
  keywords: [
    "crypto payment gateway",
    "accept crypto payments",
    "cryptocurrency payment API",
    "USDT BEP20 payment gateway",
    "bitcoin payment gateway",
    "ethereum payment gateway",
    "stablecoin payments",
    "crypto checkout",
    "BEP20 USDT payouts",
    "crypto merchant API",
  ],
} as const;

/**
 * Public, indexable informational pages — the only static entries allowed in
 * sitemap.xml. Each one must have its own `metadata` (unique title +
 * description + canonical). Transactional, authenticated and unreviewed-legal
 * routes are intentionally absent.
 */
export const PUBLIC_ROUTES: {
  path: string;
  changeFrequency: "daily" | "weekly" | "monthly" | "yearly";
  priority: number;
}[] = [
  { path: "/", changeFrequency: "weekly", priority: 1 },
  { path: "/pricing", changeFrequency: "monthly", priority: 0.9 },
  { path: "/docs", changeFrequency: "weekly", priority: 0.9 },
  { path: "/blog", changeFrequency: "weekly", priority: 0.9 },
  { path: "/currencies", changeFrequency: "monthly", priority: 0.8 },
  { path: "/developers", changeFrequency: "monthly", priority: 0.8 },
  { path: "/integrations", changeFrequency: "monthly", priority: 0.8 },
  { path: "/security", changeFrequency: "monthly", priority: 0.7 },
  { path: "/support", changeFrequency: "weekly", priority: 0.7 },
  { path: "/about", changeFrequency: "monthly", priority: 0.6 },
  { path: "/contact", changeFrequency: "monthly", priority: 0.5 },
  { path: "/changelog", changeFrequency: "weekly", priority: 0.5 },
  { path: "/status", changeFrequency: "daily", priority: 0.4 },
];

/**
 * Routes that MUST NOT be indexable. Pages here carry
 * `robots: { index: false }` in their own metadata and never appear in the
 * sitemap. Legal pages stay here while they are unreviewed drafts
 * (see docs/compliance/LEGAL_REVIEW_CHECKLIST.md) and move to PUBLIC_ROUTES
 * only after an external legal sign-off.
 */
export const NOINDEX_ROUTES = [
  // authentication / account flows
  "/login",
  "/signup",
  "/verify",
  // unreviewed legal drafts — do not index until reviewed
  "/privacy-policy",
  "/terms-of-service",
  "/refund-policy",
  "/aml-policy",
  "/acceptable-use-policy",
  "/cookie-policy",
  "/merchant-agreement",
] as const;

/**
 * Paths that must never be crawled (private, transactional or API surface).
 * robots.txt is a crawling directive, not an access control: authentication and
 * authorization on the server remain the real protection.
 *
 * NOTE: we intentionally do NOT disallow pages whose de-indexing relies on a
 * `noindex` meta tag (login, signup, legal drafts) — a crawler that is blocked
 * from fetching a URL can never read the `noindex`, so those stay crawlable but
 * non-indexable.
 */
export const DISALLOW = [
  "/api/",
  "/dashboard",
  "/admin",
  "/pay/",
  "/link/",
  // /demo mints a real (nominal) invoice and 302-redirects into /pay/, so it is a
  // transactional endpoint, not a content page — keep crawlers out of it.
  "/demo",
];

/** Absolute URL for a site-relative path. `/` maps to the apex with a slash. */
export function absoluteUrl(path: string): string {
  if (!path || path === "/") return `${SITE_URL}/`;
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * AI assistants and answer engines. Listing them explicitly (instead of relying
 * on the "*" group) makes it unambiguous that they may crawl the public pages,
 * which is how services like ChatGPT, Claude and Perplexity can discover and
 * cite IgnisPayments. Private and transactional routes stay disallowed.
 */
export const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-Web",
  "anthropic-ai",
  "PerplexityBot",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
  "Bytespider",
  "Amazonbot",
  "cohere-ai",
  "Meta-ExternalAgent",
  "YouBot",
  "Diffbot",
  "AI2Bot",
];

/** Pure robots.txt configuration, shared by the route and the tests. */
export function robotsConfig(blockAll: boolean) {
  if (blockAll) {
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }
  return {
    rules: [
      { userAgent: [...AI_CRAWLERS], allow: "/", disallow: [...DISALLOW] },
      { userAgent: "*", allow: "/", disallow: [...DISALLOW] },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}

export type SitemapEntry = {
  url: string;
  lastModified: Date;
  changeFrequency: "daily" | "weekly" | "monthly" | "yearly";
  priority: number;
};

/** Pure sitemap builder: eligible static pages + published blog posts. */
export function sitemapEntries(
  posts: { slug: string; updatedAt: string }[],
): SitemapEntry[] {
  const contentDate = new Date(CONTENT_DATE);
  return [
    ...PUBLIC_ROUTES.map((r) => ({
      url: absoluteUrl(r.path),
      lastModified: contentDate,
      changeFrequency: r.changeFrequency,
      priority: r.priority,
    })),
    ...posts.map((p) => ({
      url: absoluteUrl(`/blog/${p.slug}`),
      lastModified: new Date(p.updatedAt),
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];
}

export type BreadcrumbItem = { name: string; path: string };

/** BreadcrumbList JSON-LD for a page, derived from real navigable links. */
export function breadcrumbSchema(items: BreadcrumbItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

/**
 * Site-wide Organization + WebSite JSON-LD. Kept as a function so it can be
 * unit-tested (parse round-trip, no fabricated ratings) and reused by the root
 * layout. Contains no invented registration numbers, addresses or reviews.
 */
export function siteSchema() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE.name,
        url: SITE_URL,
        logo: `${SITE_URL}/brand/v3/logo.png`,
        description: SITE.description,
        slogan: SITE.tagline,
        areaServed: "Worldwide",
        knowsAbout: [
          "Cryptocurrency payment gateway",
          "Crypto payment API",
          "USDT BEP20 settlement",
          "Stablecoin payments",
          "Blockchain payment webhooks",
          "Bitcoin and Ethereum payments",
        ],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: SITE.name,
        url: SITE_URL,
        inLanguage: "en",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
    ],
  };
}
