import type { MetadataRoute } from "next";
import { sitemapEntries } from "@/lib/seo";
import { listPublished } from "@/lib/blog";

// Blog posts are added from the admin console at runtime, so build the sitemap
// per request to keep it in sync with what is actually published.
export const dynamic = "force-dynamic";

// XML sitemap for the indexable marketing pages plus every published article.
// Private/transactional routes are intentionally absent (and are also disallowed
// in robots.txt). Static pages use a stable content date rather than "now", so
// the sitemap never advertises fake freshness. The builder is a pure function in
// `src/lib/seo.ts` so it can be tested without a network or database.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Never let a storage hiccup break the sitemap; just serve the static pages.
  const posts = await listPublished().catch(() => []);
  return sitemapEntries(posts.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt })));
}
