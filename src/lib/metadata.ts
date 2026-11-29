// Central, page-level metadata builder.
//
// Every indexable public page declares its own unique title, description and
// canonical path here, and gets a matching Open Graph / Twitter card derived
// from the same values. Without this a page would inherit the root layout's
// `openGraph`, so every URL would advertise the homepage's social card — a real
// social-sharing and duplicate-signal problem.
//
// Only safe, non-fabricated data is emitted: no ratings, no invented reviews,
// no unverified company facts.

import type { Metadata } from "next";
import { absoluteUrl, SITE } from "./seo";

export type PageMetaInput = {
  /** Page title, without the brand suffix (the root template appends it). */
  title: string;
  /** Unique 140–160 character description for search and social. */
  description: string;
  /** Site-relative canonical path, e.g. `/pricing`. */
  path: string;
  /** Use the title verbatim (no ` · Brand` template) — for the homepage. */
  absoluteTitle?: boolean;
  /** Override the social-card title (defaults to `title · Brand`). */
  ogTitle?: string;
  /** Override the social-card image path (defaults to the brand card). */
  ogImage?: string;
  ogImageAlt?: string;
  /** `article` for blog posts, `website` otherwise. */
  type?: "website" | "article";
  /** Set for pages that must stay out of the index (unreviewed drafts etc.). */
  noindex?: boolean;
};

/**
 * Build the `<head>` metadata for a single public page. Canonical, Open Graph
 * and Twitter all point at the same absolute URL so they can never disagree.
 */
export function pageMetadata(input: PageMetaInput): Metadata {
  const url = absoluteUrl(input.path);
  const socialTitle = input.ogTitle ?? `${input.title} · ${SITE.name}`;
  const image = input.ogImage ?? SITE.ogImage;

  return {
    title: input.absoluteTitle ? { absolute: input.title } : input.title,
    description: input.description,
    alternates: { canonical: input.path },
    ...(input.noindex
      ? { robots: { index: false, follow: true } }
      : {}),
    openGraph: {
      type: input.type ?? "website",
      siteName: SITE.name,
      title: socialTitle,
      description: input.description,
      url,
      locale: SITE.locale,
      images: [
        {
          url: image,
          width: 1200,
          height: 630,
          alt: input.ogImageAlt ?? SITE.ogImageAlt,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description: input.description,
      images: [image],
    },
  };
}
