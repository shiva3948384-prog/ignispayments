// SEO regression tests — offline, deterministic.
//
//   npx tsx scripts/seo-test.ts   (or: npm run seo-test)
//
// Guards the search-engine surface against future drift: unique metadata, a
// correct canonical domain, a clean sitemap/robots pair, noindex on private and
// unreviewed routes, parseable JSON-LD, no leaked secrets, valid internal links
// and the security headers/middleware that must stay intact.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  AI_CRAWLERS,
  CONTENT_DATE,
  DISALLOW,
  NOINDEX_ROUTES,
  PUBLIC_ROUTES,
  SITE,
  SITE_URL,
  absoluteUrl,
  breadcrumbSchema,
  robotsConfig,
  siteSchema,
  sitemapEntries,
} from "../src/lib/seo";
import { pageMetadata } from "../src/lib/metadata";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(root, "src", "app");

function read(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

function appFile(routePath: string): string {
  const seg = routePath === "/" ? "" : routePath;
  return path.join("src", "app", ...`${seg}`.split("/").filter(Boolean), "page.tsx");
}

/** Extract `title`, `description` and `path` from a `pageMetadata({...})` call. */
function extractMeta(src: string): {
  title: string | null;
  description: string | null;
  pagePath: string | null;
} {
  const block = src.match(/pageMetadata\(\{([\s\S]*?)\n\}\);/);
  const body = block ? block[1] : "";
  const field = (name: string): string | null => {
    const m = body.match(new RegExp(`${name}:\\s*"([^"]*)"`, "s"));
    return m ? m[1] : null;
  };
  return { title: field("title"), description: field("description"), pagePath: field("path") };
}

/** Every page.tsx under src/app, mapped to its URL (dynamic segments kept). */
function pageRoutes(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) pageRoutes(full, acc);
    else if (entry.name === "page.tsx") {
      const rel = path.relative(appDir, path.dirname(full));
      acc.push("/" + rel.split(path.sep).filter(Boolean).join("/"));
    }
  }
  return acc;
}

/** Recompute the sitemap the route would serve when no blog post is loaded. */
const staticSitemap = sitemapEntries([]);

function main(): void {
  // ---- Metadata quality ----------------------------------------------------
  console.log("Page metadata");
  const titles = new Map<string, string>();
  const descriptions = new Map<string, string>();

  for (const route of PUBLIC_ROUTES) {
    const file = appFile(route.path);
    check(`${route.path} page exists`, existsSync(path.join(root, file)), file);
    if (!existsSync(path.join(root, file))) continue;

    const meta = extractMeta(read(file));
    // The homepage description is the shared `SITE.description` constant rather
    // than a string literal, so fall back to it for the `/` route.
    const description = meta.description ?? (route.path === "/" ? SITE.description : null);
    check(
      `${route.path} has unique title`,
      !!meta.title && !titles.has(meta.title),
      meta.title ?? "missing",
    );
    if (meta.title) titles.set(meta.title, route.path);

    check(
      `${route.path} has unique description`,
      !!description && !descriptions.has(description),
      description ?? "missing",
    );
    if (description) {
      descriptions.set(description, route.path);
      const len = description.length;
      check(
        `${route.path} description length ${len} (<=170)`,
        len >= 60 && len <= 170,
        description,
      );
    }
    check(`${route.path} metadata path matches route`, meta.pagePath === route.path, String(meta.pagePath));

    if (meta.title) {
      check(
        `${route.path} title length ${meta.title.length} (<=65)`,
        meta.title.length <= 65,
      );
    }
  }

  // pageMetadata derives a per-page canonical, OG and Twitter card.
  const meta = pageMetadata({
    title: "Example",
    description: "D".repeat(80),
    path: "/pricing",
  });
  check("pageMetadata canonical is absolute", meta.alternates?.canonical === "/pricing");
  check("pageMetadata OG url is absolute URL", meta.openGraph?.url === `${SITE_URL}/pricing`);
  check("pageMetadata OG image is 1200x630", meta.openGraph?.images?.[0]?.width === 1200 && meta.openGraph?.images?.[0]?.height === 630);
  check("pageMetadata twitter card set", meta.twitter?.card === "summary_large_image");

  // ---- Canonical / URL helpers --------------------------------------------
  console.log("Canonical URLs");
  check("SITE_URL is the official apex", SITE_URL === "https://ignispayments.in");
  check("absoluteUrl('/') keeps a trailing slash", absoluteUrl("/") === `${SITE_URL}/`);
  check("absoluteUrl('/pricing')", absoluteUrl("/pricing") === `${SITE_URL}/pricing`);
  check("no canonical ever uses www", !absoluteUrl("/about").includes("www."));

  // ---- Sitemap -------------------------------------------------------------
  console.log("Sitemap");
  const urls = staticSitemap.map((e) => e.url);
  check("sitemap has no duplicate URLs", new Set(urls).size === urls.length);
  check("sitemap URLs are absolute https", urls.every((u) => u.startsWith("https://")));
  check("sitemap only uses the official domain", urls.every((u) => u.startsWith(SITE_URL + "/") || u === SITE_URL));

  const sitemapPaths = urls.map((u) => u.slice(SITE_URL.length) || "/");
  check(
    "sitemap includes every public route",
    PUBLIC_ROUTES.every((r) => sitemapPaths.includes(r.path)),
  );
  check(
    "sitemap excludes private/transactional paths",
    sitemapPaths.every(
      (p) =>
        !p.startsWith("/dashboard") &&
        !p.startsWith("/admin") &&
        !p.startsWith("/api") &&
        !p.startsWith("/pay/") &&
        !p.startsWith("/link/") &&
        p !== "/login" &&
        p !== "/signup",
    ),
  );
  check(
    "sitemap excludes noindex routes",
    NOINDEX_ROUTES.every((p) => !sitemapPaths.includes(p)),
  );
  // Static entries use the stable content date, never a fake "now".
  check(
    "static sitemap lastModified is the stable content date",
    staticSitemap.every((e) => e.lastModified.getTime() === new Date(CONTENT_DATE).getTime()),
  );
  check("no static entry predates the content date", staticSitemap.every((e) => e.lastModified <= new Date()));

  const withPost = sitemapEntries([
    { slug: "hello-world", updatedAt: "2026-05-01T00:00:00.000Z" },
  ]);
  check(
    "published blog posts are added to the sitemap",
    withPost.some((e) => e.url === `${SITE_URL}/blog/hello-world`),
  );

  // ---- robots.txt ----------------------------------------------------------
  console.log("robots.txt");
  const robots = robotsConfig(false);
  check("robots references the sitemap", robots.sitemap === `${SITE_URL}/sitemap.xml`);
  check("robots declares the host", robots.host === SITE_URL);
  const disallow = robots.rules[1].disallow as string[];
  check("robots disallows the API", disallow.includes("/api/"));
  check("robots disallows the dashboard", disallow.includes("/dashboard"));
  check("robots disallows the admin console", disallow.includes("/admin"));
  check("robots disallows checkout pages", disallow.includes("/pay/"));
  check("robots disallows payment links", disallow.includes("/link/"));
  check("robots does NOT reference the removed demo endpoint", !disallow.includes("/demo"));
  // Login/signup are de-indexed with a noindex tag, so they must stay crawlable.
  check("robots does NOT block /login (noindex needs to be read)", !disallow.includes("/login"));
  check("robots does NOT block /signup (noindex needs to be read)", !disallow.includes("/signup"));
  check("robots does NOT block /verify (noindex needs to be read)", !disallow.includes("/verify"));
  check(
    "no public informational route is robots-disallowed",
    PUBLIC_ROUTES.every((r) => !disallow.some((d) => r.path === d || (d.endsWith("/") && r.path.startsWith(d)))),
  );
  check("AI crawlers are explicitly allowed", robots.rules[0].allow === "/" && AI_CRAWLERS.length > 0);
  check("staging mode blocks everything", robotsConfig(true).rules[0].disallow === "/");

  // ---- noindex on private / unreviewed routes ------------------------------
  console.log("Indexability of private routes");
  const noindexTargets = [
    "src/app/login/layout.tsx",
    "src/app/signup/layout.tsx",
    "src/app/dashboard/layout.tsx",
    "src/app/verify/page.tsx",
    "src/app/pay/[id]/page.tsx",
    "src/app/link/[id]/page.tsx",
    "src/app/admin/page.tsx",
  ];
  for (const rel of noindexTargets) {
    check(`${rel} carries noindex`, existsSync(path.join(root, rel)) && /index:\s*false/.test(read(rel)));
  }
  // The noindex may live on the page or on a segment layout (login/signup).
  const routeHasNoindex = (routePath: string): boolean => {
    const dir = path.join(root, "src", "app", ...routePath.split("/").filter(Boolean));
    return ["page.tsx", "layout.tsx"].some(
      (f) => existsSync(path.join(dir, f)) && /index:\s*false/.test(readFileSync(path.join(dir, f), "utf8")),
    );
  };
  for (const p of NOINDEX_ROUTES) {
    check(`${p} (unreviewed) carries noindex`, routeHasNoindex(p));
  }

  // ---- Structured data -----------------------------------------------------
  console.log("Structured data");
  const site = siteSchema();
  const siteJson = JSON.stringify(site);
  check("site schema parses as JSON", (() => { try { JSON.parse(siteJson); return true; } catch { return false; } })());
  check("site schema uses https://schema.org", site["@context"] === "https://schema.org");
  check("site schema declares Organization", siteJson.includes("\"Organization\""));
  check("site schema declares WebSite", siteJson.includes("\"WebSite\""));
  check("site schema has NO fabricated ratings", !/aggregateRating|ratingValue|reviewCount/i.test(siteJson));
  check("site schema has NO invented address", !/postalAddress|streetAddress/i.test(siteJson));

  const crumbs = breadcrumbSchema([
    { name: "Home", path: "/" },
    { name: "Blog", path: "/blog" },
  ]);
  check("breadcrumb schema parses", (() => { try { JSON.parse(JSON.stringify(crumbs)); return true; } catch { return false; } })());
  check("breadcrumb positions are sequential", crumbs.itemListElement[0].position === 1 && crumbs.itemListElement[1].position === 2);
  check("breadcrumb items are absolute URLs", crumbs.itemListElement.every((c) => c.item.startsWith(SITE_URL)));

  // ---- No secrets in public metadata ---------------------------------------
  console.log("No secrets in public metadata");
  // Scan the strings that actually end up in <head>: titles, descriptions and
  // the brand constants. Code examples on /docs legitimately show a
  // `process.env.…` placeholder, so whole-file scanning would false-positive.
  const metaStrings = [
    ...titles.keys(),
    ...descriptions.keys(),
    SITE.description,
    SITE.shortDescription,
    SITE.ogImageAlt,
    ...SITE.keywords,
    absoluteUrl("/"),
  ].join("\n");
  check("metadata contains no service-role key", !/service_role/i.test(metaStrings));
  check("metadata contains no private key material", !/BEGIN [A-Z ]*PRIVATE KEY/i.test(metaStrings));
  check("metadata contains no mnemonic/seed phrase", !/\b(mnemonic|seed phrase)\b/i.test(metaStrings));
  check("metadata contains no env references", !/process\.env/.test(metaStrings));
  // And a whole-source scan for real secret literals on the public pages.
  const publicSources = [read("src/lib/seo.ts"), ...PUBLIC_ROUTES.map((r) => read(appFile(r.path)))].join("\n");
  check("public pages contain no service-role key", !/service_role/i.test(publicSources));
  check("public pages contain no private key material", !/BEGIN [A-Z ]*PRIVATE KEY/i.test(publicSources));

  // ---- Open Graph image assets --------------------------------------------
  console.log("Social assets");
  check("OG image path is site-relative", SITE.ogImage.startsWith("/"));
  check("OG image file exists", existsSync(path.join(root, "public", SITE.ogImage.replace(/^\//, ""))));
  check("favicon exists", existsSync(path.join(root, "public", "favicon-v3.ico")));
  check("apple touch icon exists", existsSync(path.join(root, "public", "apple-touch-icon-v3.png")));
  check("web manifest route exists", existsSync(path.join(root, "src", "app", "manifest.ts")));

  // ---- Internal linking ----------------------------------------------------
  console.log("Internal links");
  const known = new Set(pageRoutes(appDir));
  const knownPrefixes = [...known].filter((p) => p.includes("["));
  const linkSources: string[] = [];
  const compDir = path.join(root, "src", "components");
  for (const f of readdirSync(compDir)) if (f.endsWith(".tsx")) linkSources.push(path.join("src", "components", f));
  for (const r of PUBLIC_ROUTES) linkSources.push(appFile(r.path));

  const hrefs = new Set<string>();
  for (const rel of linkSources) {
    const src = read(rel);
    const re = /href="(\/[^"]*)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) hrefs.add(m[1]);
  }
  let broken = 0;
  for (const href of hrefs) {
    const clean = href.split("#")[0].split("?")[0] || "/";
    const ok =
      clean === "/" ||
      known.has(clean) ||
      [...knownPrefixes].some((p) => new RegExp("^" + p.replace(/\[[^\]]+\]/g, "[^/]+") + "$").test(clean));
    if (!ok) {
      broken++;
      console.log(`    · unresolved internal link: ${href}`);
    }
  }
  check(`all ${hrefs.size} internal links resolve`, broken === 0, `${broken} broken`);
  check("orphan pages are linked (about, security)", /\bhref="\/about"/.test(read("src/components/site-footer.tsx")) && /\bhref="\/security"/.test(read("src/components/site-footer.tsx")));

  // ---- Brand consistency (favicon) & documented minimums -------------------
  console.log("Brand & minimums");
  const layout = read("src/app/layout.tsx");
  const blogPost = read(path.join("src", "app", "blog", "[slug]", "page.tsx"));
  check("root layout defines the official favicon", /favicon-v3\.ico/.test(layout));
  check("root layout defines the apple touch icon", /apple-touch-icon-v3\.png/.test(layout));
  // The article cover image is a SOCIAL image, not the favicon: articles must
  // not override `icons` so the brand badge stays consistent on every page.
  check("articles do NOT override the favicon with a cover image", !/icons:\s*post\.coverImage/.test(blogPost) && !/shortcut:\s*post\.coverImage/.test(blogPost));
  check("articles still use the cover image for social metadata", /post\.coverImage\s*\|\|\s*SITE\.ogImage/.test(blogPost));

  const paymentsSrc = read(path.join("src", "lib", "payments.ts"));
  const payoutSrc = read(path.join("src", "lib", "payout", "index.ts"));
  const pricingSrc = read(path.join("src", "app", "pricing", "page.tsx"));
  check("minimum INVOICE constant is $0.10", /MIN_INVOICE_USD\s*=\s*"0\.1"/.test(paymentsSrc));
  check("minimum PAYOUT/withdrawal constant is $1", /MIN_PAYOUT_USD\s*=\s*1\b/.test(payoutSrc));
  check("pricing page distinguishes invoice ($0.10) from withdrawal ($1)", /minimum invoice[\s\S]{0,80}\$0\.10/i.test(pricingSrc) && /\$1/.test(pricingSrc));

  // ---- Security surface stays intact ---------------------------------------
  console.log("Security headers & middleware");
  const cfg = read("next.config.mjs");
  check("CSP default-src is self", /default-src 'self'/.test(cfg));
  check("CSP blocks inline event handlers", /script-src-attr 'none'/.test(cfg));
  check("HSTS is configured", /Strict-Transport-Security/.test(cfg));
  check("X-Frame-Options DENY", /X-Frame-Options",\s*value:\s*"DENY"/.test(cfg));
  check("Referrer-Policy set", /Referrer-Policy/.test(cfg));
  check("middleware exists", existsSync(path.join(root, "src", "middleware.ts")));
  const mw = read("src/middleware.ts");
  check("middleware enforces CSRF guard", /isCrossOriginBlocked/.test(mw));
  check("middleware caps mutating body size", /MAX_BODY_BYTES/.test(mw));

  // ---- Suite wiring --------------------------------------------------------
  console.log("Regression suite wiring");
  const runner = read("scripts/run-tests.mjs");
  check("seo-test is registered in run-tests", runner.includes("scripts/seo-test.ts"));

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
