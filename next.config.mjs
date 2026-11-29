import path from "node:path";

const isProd = process.env.NODE_ENV === "production";

/**
 * Content-Security-Policy.
 *
 * The app renders a few inline `style={{ ... }}` attributes (dynamic colors in
 * the coin table, layout tweaks) and Next.js inlines small bootstrap scripts,
 * so `'unsafe-inline'` is required for `script-src`/`style-src`. Everything else
 * is locked to same-origin: all assets (fonts, coin logos, icons) are bundled
 * with the app, and the browser only ever talks back to this server.
 *
 * The CSP is applied in production only, so `next dev` (which needs eval and
 * websockets for Fast Refresh) keeps working unchanged.
 *
 * Blog cover images and inline article images are uploaded to Supabase Storage
 * (a different origin), so `img-src` must allow that host or the browser blocks
 * them. `*.supabase.co` covers the storage subdomain for every project.
 */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  // Next.js inlines a small bootstrap script, so script-src needs
  // 'unsafe-inline'. Inline *event-handler attributes* (onclick=…) are not used
  // anywhere, so forbid them outright — an injected `onerror=` cannot run.
  "script-src-attr 'none'",
  "style-src 'self'",
  // React renders a few inline `style={{ ... }}` attributes (dynamic colors in
  // the coin table, layout tweaks). Those are governed by `style-src-attr`, so
  // they can keep `'unsafe-inline'` while inline `<style>` *elements* are
  // restricted to same-origin stylesheets. Verified in a real browser: zero CSP
  // violations and no rendering change (see docs/security/CSP_EVALUATION.md).
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.supabase.co",
  "font-src 'self' data:",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'self'",
  "frame-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

/** Headers applied to every response. */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  // The app is fully self-contained, so it never needs to be embedded or to
  // share a browsing context with another origin.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  // Modern browsers ignore the legacy XSS auditor; explicitly disable it so an
  // old one cannot misfire on our (safe) inline styles.
  { key: "X-XSS-Protection", value: "0" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=()",
  },
  ...(isProd ? [{ key: "Content-Security-Policy", value: csp }] : []),
  // HSTS only matters over HTTPS; set it in production so browsers refuse to
  // downgrade. Harmless (ignored) on plain-HTTP hosts.
  ...(isProd
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]
    : []),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  // Emit a self-contained server bundle at .next/standalone (used by Docker /
  // bare-metal deploys). `next start` still works for a normal Node deploy.
  output: "standalone",

  // Keep file tracing inside this project (there is an unrelated lockfile in the
  // user's home directory that Next would otherwise pick up). This also makes
  // the standalone output self-contained.
  outputFileTracingRoot: path.resolve("."),

  // Prisma ships a native query engine that must be copied into the standalone
  // bundle; force-include it so the traced output can actually open the DB.
  outputFileTracingIncludes: {
    "/*": [
      "./node_modules/.prisma/client/**/*",
      "./node_modules/@prisma/client/**/*",
    ],
  },

  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // Coin logos are stable, content-named SVGs. Let browsers and the
        // Cloudflare edge hold them for a year so they never reach the origin.
        source: "/coins/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
};

export default nextConfig;

// Make Cloudflare bindings available to `next dev` so local development matches
// the Worker runtime.
//
// This must NOT run during `next build`: `initOpenNextCloudflareForDev` loads
// `wrangler` (and its native `workerd` binary), which is pointless for a
// production build and fails to relocate on musl (Alpine / Docker). Loading it
// lazily and only in the dev server keeps `next build` free of the edge runtime.
if (process.env.NODE_ENV === "development") {
  void import("@opennextjs/cloudflare").then(({ initOpenNextCloudflareForDev }) => {
    void initOpenNextCloudflareForDev();
  });
}
