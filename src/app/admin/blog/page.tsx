import Link from "next/link";
import { redirect } from "next/navigation";

import { isAdmin } from "@/lib/admin-auth";
import { listAllPosts, type BlogPost } from "@/lib/blog";
import { PostActions } from "./post-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Blog · Admin", robots: { index: false } };

function fmt(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default async function AdminBlogPage() {
  if (!(await isAdmin())) redirect("/admin/login");

  let posts: BlogPost[] = [];
  let error: string | null = null;
  try {
    posts = await listAllPosts();
  } catch {
    error = "Could not load posts from storage. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.";
  }

  const published = posts.filter((p) => p.status === "published").length;
  const drafts = posts.length - published;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="between">
        <div>
          <h1 className="page-title">Blog</h1>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            {published} published · {drafts} draft{drafts === 1 ? "" : "s"}.
            Everything published appears at{" "}
            <Link href="/blog" target="_blank" style={{ color: "var(--blue)" }}>
              /blog
            </Link>
            .
          </p>
        </div>
        <Link className="btn btn-primary btn-sm" href="/admin/blog/new">
          New post
        </Link>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Status</th>
              <th>Published</th>
              <th>Updated</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {posts.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  No posts yet.{" "}
                  <Link href="/admin/blog/new" style={{ color: "var(--blue)" }}>
                    Write the first one
                  </Link>
                  .
                </td>
              </tr>
            ) : (
              posts.map((p) => (
                <tr key={p.id}>
                  <td style={{ minWidth: 240 }}>
                    <Link
                      href={`/admin/blog/${p.id}`}
                      style={{ fontWeight: 650, color: "var(--text)" }}
                    >
                      {p.title}
                    </Link>
                    <div className="muted small mono" style={{ marginTop: 3 }}>
                      /blog/{p.slug}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`badge ${p.status === "published" ? "badge-live" : ""}`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                    {fmt(p.publishedAt)}
                  </td>
                  <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                    {fmt(p.updatedAt)}
                  </td>
                  <td>
                    <PostActions
                      id={p.id}
                      title={p.title}
                      slug={p.slug}
                      status={p.status}
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}