import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";

import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { JsonLd } from "@/components/json-ld";
import { Markdown } from "@/components/markdown";
import {
  deriveExcerpt,
  getPublishedBySlug,
  readingMinutes,
  tagList,
} from "@/lib/blog";
import { breadcrumbSchema, SITE, SITE_URL } from "@/lib/seo";

// `generateMetadata` and the page both need the post. React's `cache()` dedupes
// them into a single Supabase Storage read per request.
const getPost = cache(getPublishedBySlug);

// Content is edited in the admin console, so render fresh on every request.
export const dynamic = "force-dynamic";

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const post = await getPost(slug);

  if (!post) {
    return {
      title: "Article not found",
      robots: { index: false, follow: false },
    };
  }

  const title = post.seoTitle || post.title;
  const description = post.seoDescription || deriveExcerpt(post);
  const image = post.coverImage || SITE.ogImage;

  return {
    // `absolute` opts this page out of the site-wide " · IgnisPayments" suffix,
    // so search results show exactly the article title the editor wrote.
    title: { absolute: title },
    description,
    keywords: tagList(post),
    alternates: { canonical: `/blog/${post.slug}` },
    // The browser-tab icon is intentionally NOT overridden here: every page,
    // articles included, keeps the single official IgnisPayments badge defined
    // in the root layout, so the brand mark is consistent across the whole site.
    // The article's cover image is used only for social sharing (Open Graph /
    // Twitter below and the `BlogPosting` image), never as the favicon.
    openGraph: {
      type: "article",
      url: `${SITE_URL}/blog/${post.slug}`,
      title,
      description,
      images: [{ url: image, alt: post.title }],
      publishedTime: post.publishedAt ?? post.createdAt,
      modifiedTime: post.updatedAt,
      authors: [post.author],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

export default async function BlogPostPage({ params }: Props) {
  const { slug } = await params;
  const post = await getPost(slug);
  if (!post) notFound();

  const date = formatDate(post.publishedAt ?? post.createdAt);
  const tags = tagList(post);

  const schema = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    "@id": `${SITE_URL}/blog/${post.slug}#article`,
    headline: post.title,
    description: post.seoDescription || deriveExcerpt(post),
    image: post.coverImage ? [post.coverImage] : [`${SITE_URL}${SITE.ogImage}`],
    datePublished: post.publishedAt ?? post.createdAt,
    dateModified: post.updatedAt,
    inLanguage: "en",
    author: { "@type": "Person", name: post.author },
    publisher: { "@id": `${SITE_URL}/#organization` },
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": `${SITE_URL}/blog/${post.slug}`,
    },
    keywords: tags.join(", "),
  };

  return (
    <>
      <JsonLd data={schema} />
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Blog", path: "/blog" },
          { name: post.title, path: `/blog/${post.slug}` },
        ])}
      />
      <SiteNav />

      <main className="container article-wrap">
        <article className="article">
          <Link href="/blog" className="article-back">
            ← All articles
          </Link>

          {tags.length > 0 && (
            <div className="blog-tags" style={{ marginTop: 18 }}>
              {tags.map((t) => (
                <span className="tag" key={t}>
                  {t}
                </span>
              ))}
            </div>
          )}

          <h1 className="article-title">{post.title}</h1>

          <div className="article-meta">
            <span>{post.author}</span>
            {date && (
              <>
                <span aria-hidden>·</span>
                <time dateTime={post.publishedAt ?? post.createdAt}>{date}</time>
              </>
            )}
            <span aria-hidden>·</span>
            <span>{readingMinutes(post.content)} min read</span>
          </div>

          {post.coverImage && (
            <div className="article-cover">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={post.coverImage} alt={post.title} />
            </div>
          )}

          <div className="article-body">
            <Markdown content={post.content} />
          </div>

          <div className="card article-cta">
            <h2 className="card-title" style={{ marginBottom: 4 }}>
              Accept crypto in one API call
            </h2>
            <p className="muted small" style={{ margin: "0 0 12px" }}>
              18 coins in, USDT-BEP20 out — a flat $0.01 network fee and a 0.5%
              swap fee.
            </p>
            <div className="row wrap">
              <Link className="btn btn-primary" href="/signup">
                Get an API key
              </Link>
              <Link className="btn" href="/docs">
                Read the docs
              </Link>
            </div>
          </div>
        </article>
      </main>

      <SiteFooter />
    </>
  );
}