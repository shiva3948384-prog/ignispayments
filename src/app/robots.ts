import type { MetadataRoute } from "next";
import { robotsConfig } from "@/lib/seo";

/**
 * Dynamically served /robots.txt.
 *
 * Production: every eligible public page is crawlable; the dashboard, admin
 * console, API and per-payment checkout pages are disallowed. Login, signup and
 * the unreviewed legal drafts are NOT disallowed here — they are de-indexed with
 * a `noindex` meta tag instead, which a blocked crawler could never read.
 *
 * Non-production (staging / preview): set `SEO_NOINDEX=1` to switch the whole
 * site to a global `Disallow: /` so a copy of the site is never indexed. Local
 * `next dev` is only reachable on localhost and is therefore not crawlable.
 *
 * The rule set itself lives in `src/lib/seo.ts` (`robotsConfig`) so it can be
 * unit-tested without a server.
 */
export default function robots(): MetadataRoute.Robots {
  return robotsConfig(process.env.SEO_NOINDEX === "1");
}
