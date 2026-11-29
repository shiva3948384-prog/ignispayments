"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Markdown } from "@/components/markdown";
import { slugify } from "@/lib/slug";
import type { BlogPost, BlogStatus } from "@/lib/blog";

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // datetime-local wants `YYYY-MM-DDTHH:mm` in local time.
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function BlogEditor({ post }: { post: BlogPost | null }) {
  const router = useRouter();

  const [title, setTitle] = useState(post?.title ?? "");
  const [slug, setSlug] = useState(post?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(Boolean(post));
  const [excerpt, setExcerpt] = useState(post?.excerpt ?? "");
  const [content, setContent] = useState(post?.content ?? "");
  const [coverImage, setCoverImage] = useState(post?.coverImage ?? "");
  const [tags, setTags] = useState(post?.tags ?? "");
  const [author, setAuthor] = useState(post?.author ?? "IgnisPayments");
  const [status, setStatus] = useState<BlogStatus>(post?.status ?? "draft");
  const [seoTitle, setSeoTitle] = useState(post?.seoTitle ?? "");
  const [seoDescription, setSeoDescription] = useState(post?.seoDescription ?? "");
  const [publishedAt, setPublishedAt] = useState(
    toLocalInput(post?.publishedAt ?? null),
  );

  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<"cover" | "inline" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const contentRef = useRef<HTMLTextAreaElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);
  const inlineInput = useRef<HTMLInputElement>(null);

  function onTitleChange(value: string) {
    setTitle(value);
    if (!slugTouched) setSlug(slugify(value));
  }

  async function upload(file: File): Promise<string> {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/admin/blog/upload", { method: "POST", body: fd });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.url) {
      throw new Error(json.error ?? "Upload failed. Please retry.");
    }
    return json.url as string;
  }

  async function uploadCover(file: File) {
    setUploading("cover");
    setMsg(null);
    try {
      setCoverImage(await upload(file));
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Upload failed." });
    } finally {
      setUploading(null);
    }
  }

  async function uploadInline(file: File) {
    setUploading("inline");
    setMsg(null);
    try {
      const url = await upload(file);
      const markdown = `\n![${file.name.replace(/\.[a-z0-9]+$/i, "")}](${url})\n`;
      insertAtCursor(markdown);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Upload failed." });
    } finally {
      setUploading(null);
    }
  }

  function insertAtCursor(text: string) {
    const el = contentRef.current;
    if (!el) {
      setContent((c) => c + text);
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const next = content.slice(0, start) + text + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + text.length;
      el.selectionStart = pos;
      el.selectionEnd = pos;
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!title.trim()) {
      setMsg({ ok: false, text: "A title is required." });
      return;
    }
    setBusy(true);
    setMsg(null);

    const payload = {
      title: title.trim(),
      slug: slug.trim() || undefined,
      excerpt,
      content,
      coverImage: coverImage.trim() || null,
      tags,
      author: author.trim() || "IgnisPayments",
      status,
      seoTitle: seoTitle.trim() || null,
      seoDescription: seoDescription.trim() || null,
      publishedAt: fromLocalInput(publishedAt),
    };

    try {
      const res = await fetch(
        post ? `/api/admin/blog/${post.id}` : "/api/admin/blog",
        {
          method: post ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({
          ok: false,
          text: json.error ?? `Could not save (server returned ${res.status}).`,
        });
        return;
      }
      router.push("/admin/blog");
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Network error. Please retry." });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!post || busy) return;
    if (
      !window.confirm(
        `Delete “${post.title}”? This permanently removes the article and cannot be undone.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/blog/${post.id}`, { method: "DELETE" });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setMsg({ ok: false, text: json.error ?? "Could not delete the post." });
        return;
      }
      router.push("/admin/blog");
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Network error. Please retry." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" style={{ gap: 22 }} onSubmit={save}>
      <div className="between">
        <div>
          <Link
            href="/admin/blog"
            className="muted small"
            style={{ color: "var(--muted)" }}
          >
            ← All posts
          </Link>
          <h1 className="page-title" style={{ marginTop: 6 }}>
            {post ? "Edit post" : "New post"}
          </h1>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {post && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={remove}
              disabled={busy}
            >
              Delete
            </button>
          )}
          <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>
            {busy ? "Saving..." : status === "published" ? "Save & publish" : "Save draft"}
          </button>
        </div>
      </div>

      {msg && (
        <div className={`alert ${msg.ok ? "alert-ok" : "alert-error"}`}>{msg.text}</div>
      )}

      <div className="grid-2" style={{ marginTop: 0, alignItems: "start" }}>
        {/* ---------------- main column ---------------- */}
        <div className="stack" style={{ gap: 18 }}>
          <div className="card stack" style={{ gap: 14 }}>
            <div>
              <label className="muted small" htmlFor="post-title">
                Title
              </label>
              <input
                id="post-title"
                className="input"
                style={{ width: "100%", marginTop: 6, fontSize: 18, fontWeight: 650 }}
                value={title}
                onChange={(e) => onTitleChange(e.target.value)}
                placeholder="How to accept crypto payments in 2026"
                maxLength={200}
              />
            </div>

            <div>
              <label className="muted small" htmlFor="post-slug">
                URL slug
              </label>
              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                <span className="muted small mono">/blog/</span>
                <input
                  id="post-slug"
                  className="input mono"
                  style={{ flex: 1, fontSize: 13 }}
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value);
                  }}
                  placeholder="how-to-accept-crypto-payments"
                  maxLength={200}
                />
              </div>
              <div className="muted small" style={{ marginTop: 6 }}>
                Leave it alone to auto-generate from the title. Changing it later
                changes the public URL.
              </div>
            </div>

            <div>
              <label className="muted small" htmlFor="post-excerpt">
                Excerpt <span className="muted-2">(card + meta description)</span>
              </label>
              <textarea
                id="post-excerpt"
                className="input"
                style={{ width: "100%", marginTop: 6, minHeight: 70, resize: "vertical" }}
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
                placeholder="One or two sentences shown on the blog index and in search results."
                maxLength={500}
              />
            </div>
          </div>

          <div className="card stack" style={{ gap: 10 }}>
            <div className="between">
              <div className="muted small" style={{ fontWeight: 650 }}>
                Content (Markdown)
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => inlineInput.current?.click()}
                  disabled={uploading !== null}
                >
                  {uploading === "inline" ? "Uploading..." : "Insert image"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setPreview((p) => !p)}
                >
                  {preview ? "Edit" : "Preview"}
                </button>
              </div>
            </div>

            <input
              ref={inlineInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadInline(f);
              }}
            />

            {preview ? (
              <div className="article-body" style={{ minHeight: 320 }}>
                <Markdown content={content || "_Nothing to preview yet._"} />
              </div>
            ) : (
              <textarea
                ref={contentRef}
                className="input mono"
                style={{
                  width: "100%",
                  minHeight: 420,
                  resize: "vertical",
                  lineHeight: 1.6,
                  fontSize: 13,
                }}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={"## A heading\n\nWrite your article. **Bold**, *italic*, [links](https://example.com) and ![images](url) all work."}
              />
            )}
          </div>
        </div>

        {/* ---------------- side column ---------------- */}
        <div className="stack" style={{ gap: 18 }}>
          <div className="card stack" style={{ gap: 12 }}>
            <div className="card-title" style={{ fontSize: 16 }}>
              Publish
            </div>
            <div>
              <label className="muted small" htmlFor="post-status">
                Status
              </label>
              <select
                id="post-status"
                className="input"
                style={{ width: "100%", marginTop: 6 }}
                value={status}
                onChange={(e) => setStatus(e.target.value as BlogStatus)}
              >
                <option value="draft">Draft (hidden)</option>
                <option value="published">Published (live)</option>
              </select>
            </div>
            <div>
              <label className="muted small" htmlFor="post-date">
                Publish date
              </label>
              <input
                id="post-date"
                type="datetime-local"
                className="input"
                style={{ width: "100%", marginTop: 6 }}
                value={publishedAt}
                onChange={(e) => setPublishedAt(e.target.value)}
              />
              <div className="muted small" style={{ marginTop: 6 }}>
                Optional. Leave blank to use the moment you publish.
              </div>
            </div>
            <div>
              <label className="muted small" htmlFor="post-author">
                Author
              </label>
              <input
                id="post-author"
                className="input"
                style={{ width: "100%", marginTop: 6 }}
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                maxLength={120}
              />
            </div>
          </div>

          <div className="card stack" style={{ gap: 12 }}>
            <div className="card-title" style={{ fontSize: 16 }}>
              Cover image
            </div>
            {coverImage ? (
              <div className="editor-cover">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={coverImage} alt="Cover preview" />
              </div>
            ) : (
              <div className="editor-cover editor-cover-empty">
                <span className="muted small">No cover selected</span>
              </div>
            )}
            <input
              ref={coverInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadCover(f);
              }}
            />
            <div className="row wrap" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => coverInput.current?.click()}
                disabled={uploading !== null}
              >
                {uploading === "cover" ? "Uploading..." : "Upload image"}
              </button>
              {coverImage && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setCoverImage("")}
                >
                  Remove
                </button>
              )}
            </div>
            <input
              className="input mono"
              style={{ width: "100%", fontSize: 12 }}
              value={coverImage}
              onChange={(e) => setCoverImage(e.target.value)}
              placeholder="…or paste an image URL"
            />
          </div>

          <div className="card stack" style={{ gap: 12 }}>
            <div className="card-title" style={{ fontSize: 16 }}>
              Search preview (SEO)
            </div>
            <div>
              <label className="muted small" htmlFor="post-tags">
                Tags <span className="muted-2">(comma separated)</span>
              </label>
              <input
                id="post-tags"
                className="input"
                style={{ width: "100%", marginTop: 6 }}
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="payments, USDT, BEP20"
                maxLength={500}
              />
            </div>
            <div>
              <label className="muted small" htmlFor="post-seo-title">
                SEO title <span className="muted-2">(optional)</span>
              </label>
              <input
                id="post-seo-title"
                className="input"
                style={{ width: "100%", marginTop: 6 }}
                value={seoTitle}
                onChange={(e) => setSeoTitle(e.target.value)}
                placeholder={title || "Defaults to the post title"}
                maxLength={200}
              />
              <div className="muted small" style={{ marginTop: 4 }}>
                {seoTitle.length}/60 recommended
              </div>
            </div>
            <div>
              <label className="muted small" htmlFor="post-seo-desc">
                Meta description <span className="muted-2">(optional)</span>
              </label>
              <textarea
                id="post-seo-desc"
                className="input"
                style={{ width: "100%", marginTop: 6, minHeight: 72, resize: "vertical" }}
                value={seoDescription}
                onChange={(e) => setSeoDescription(e.target.value)}
                placeholder={excerpt || "Defaults to the excerpt"}
                maxLength={400}
              />
              <div className="muted small" style={{ marginTop: 4 }}>
                {seoDescription.length}/160 recommended
              </div>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}