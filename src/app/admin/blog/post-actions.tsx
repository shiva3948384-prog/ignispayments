"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";

import type { BlogStatus } from "@/lib/blog";

// Row controls for the admin blog list: view, publish/unpublish, delete.
// Kept client-side so the list stays a server component with no JS payload
// beyond these three buttons.
export function PostActions({
  id,
  title,
  slug,
  status,
}: {
  id: string;
  title: string;
  slug: string;
  status: BlogStatus;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"toggle" | "delete" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function toggle() {
    if (busy) return;
    setBusy("toggle");
    setErr(null);
    const next: BlogStatus = status === "published" ? "draft" : "published";
    try {
      const res = await fetch(`/api/admin/blog/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setErr(json.error ?? "Could not update the post.");
        return;
      }
      router.refresh();
    } catch {
      setErr("Network error. Please retry.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (busy) return;
    if (
      !window.confirm(
        `Delete “${title}”? This permanently removes the article and cannot be undone.`,
      )
    ) {
      return;
    }
    setBusy("delete");
    setErr(null);
    try {
      const res = await fetch(`/api/admin/blog/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setErr(json.error ?? "Could not delete the post.");
        return;
      }
      router.refresh();
    } catch {
      setErr("Network error. Please retry.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack" style={{ gap: 6, alignItems: "flex-end" }}>
      <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
        {status === "published" && (
          <Link
            className="btn btn-sm btn-ghost"
            href={`/blog/${slug}`}
            target="_blank"
          >
            View
          </Link>
        )}
        <Link className="btn btn-sm" href={`/admin/blog/${id}`}>
          Edit
        </Link>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={toggle}
          disabled={busy !== null}
        >
          {busy === "toggle"
            ? "Saving..."
            : status === "published"
              ? "Unpublish"
              : "Publish"}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          onClick={remove}
          disabled={busy !== null}
        >
          {busy === "delete" ? "Deleting..." : "Delete"}
        </button>
      </div>
      {err && (
        <div className="muted small" style={{ color: "#b42318" }}>
          {err}
        </div>
      )}
    </div>
  );
}