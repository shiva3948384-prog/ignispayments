import Link from "next/link";

import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { JsonLd } from "@/components/json-ld";
import { BrandMark } from "@/components/icons";
import {
  deriveExcerpt,
  listPublished,
  readingMinutes,
  tagList,
  type BlogPost,
} from "@/lib/blog";
import { SITE, SITE_URL } from "@/lib/seo";
import { pageMetadata } from "@/lib/metadata";

// Posts live in object storage and can change any time an editor saves, so this
// page is rendered per request instead of being frozen at build time.
export const dynamic = "force-dynamic";

export const metadata = pageMetadata({
  title: "Crypto Payments Blog",
  description:
    "Guides on accepting cryptocurrency payments, USDT-BEP20 settlement, gateway fees, checkout UX and building with the IgnisPayments API.",
  path: "/blog",
  ogTitle: "Crypto Payments Blog · IgnisPayments",
});

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function PostCard({ post }: { post: BlogPost }) {
  const date = formatDate(post.publishedAt ?? post.createdAt);
  const tags = tagList(post).slice(0, 3);
  return (
    <Link className="blog-card" href={`/blog/${post.slug}`}>
      <div className="blog-cover">
        {post.coverImage ? (
          // Cover art is user-uploaded, so a plain <img> avoids next/image's
          // remote-domain allowlist while keeping the layout stable.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.coverImage} alt={post.title} loading="lazy" />
        ) : (
          <span className="blog-cover-fallback" aria-hidden>
            <BrandMark size={56} />
          </span>
        )}
      </div>
      <div className="blog-card-body">
        {tags.length > 0 && (
          <div className="blog-tags">
            {tags.map((t) => (
              <span className="tag" key={t}>
                {t}
              </span>
            ))}
          </div>
        )}
        <h2 className="blog-card-title">{post.title}</h2>
        <p className="blog-card-excerpt">{deriveExcerpt(post)}</p>
        <div className="blog-meta">
          <span>{date}</span>
          <span aria-hidden>·</span>
          <span>{readingMinutes(post.content)} min read</span>
        </div>
      </div>
    </Link>
  );
}

export default async function BlogIndexPage() {
  const posts = await listPublished();

  const schema = {
    "@context": "https://schema.org",
    "@type": "Blog",
    "@id": `${SITE_URL}/blog#blog`,
    name: "IgnisPayments Blog",
    url: `${SITE_URL}/blog`,
    description:
      "Guides on accepting cryptocurrency payments, USDT-BEP20 settlement and building with the IgnisPayments API.",
    publisher: { "@id": `${SITE_URL}/#organization` },
    blogPost: posts.slice(0, 20).map((p) => ({
      "@type": "BlogPosting",
      headline: p.title,
      url: `${SITE_URL}/blog/${p.slug}`,
      datePublished: p.publishedAt ?? p.createdAt,
      dateModified: p.updatedAt,
    })),
  };

  return (
    <>
      <JsonLd data={schema} />
      <SiteNav />

      <main className="container blog-page">
        <header className="blog-hero">
          <span className="eyebrow">Resources</span>
          <h1>The IgnisPayments Blog</h1>
          <p className="muted" style={{ maxWidth: 640, lineHeight: 1.7 }}>
            Practical guides on accepting cryptocurrency, settling in USDT on BNB
            Smart Chain, keeping fees low and shipping a checkout your customers
            trust.
          </p>
        </header>

        {posts.length === 0 ? (
          <div className="card blog-empty">
            <BrandMark size={48} />
            <h2 className="card-title" style={{ marginTop: 14 }}>
              First articles are on the way
            </h2>
            <p className="muted" style={{ marginTop: 6 }}>
              We are writing up how crypto payments work, how our $0.01 gas and
              0.5% swap fees compare, and how to wire the API into a store. In the
              meantime, explore the API reference.
            </p>
            <Link className="btn btn-primary" href="/docs" style={{ marginTop: 8 }}>
              Read the API docs
            </Link>
          </div>
        ) : (
          <div className="blog-grid">
            {posts.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
          </div>
        )}

        <div className="card blog-cta">
          <div>
            <h2 className="card-title" style={{ marginBottom: 4 }}>
              Start accepting crypto today
            </h2>
            <p className="muted small" style={{ margin: 0 }}>
              One REST API, 18 coins in, USDT-BEP20 settlement out.
            </p>
          </div>
          <Link className="btn btn-primary" href="/signup">
            Create a merchant account
          </Link>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}