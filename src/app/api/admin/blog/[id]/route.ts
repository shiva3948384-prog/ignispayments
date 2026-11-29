import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isAdmin } from "@/lib/admin-auth";
import { deletePost, getPostById, setPostStatus, updatePost } from "@/lib/blog";

// Single admin blog post.
//   GET    /api/admin/blog/{id}
//   PUT    /api/admin/blog/{id}   → full update
//   DELETE /api/admin/blog/{id}

export const dynamic = "force-dynamic";

const PostBody = z.object({
  title: z.string().trim().min(1).max(200),
  slug: z.string().trim().max(200).optional(),
  excerpt: z.string().max(500).optional(),
  content: z.string().max(200_000).optional(),
  coverImage: z.string().max(2_000).nullable().optional(),
  tags: z.string().max(500).optional(),
  author: z.string().max(120).optional(),
  status: z.enum(["draft", "published"]).optional(),
  seoTitle: z.string().max(200).nullable().optional(),
  seoDescription: z.string().max(400).nullable().optional(),
  publishedAt: z.string().max(40).nullable().optional(),
});

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id } = await params;
  try {
    const post = await getPostById(id);
    if (!post) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ post });
  } catch {
    return NextResponse.json(
      { error: "Could not load the post. Please retry." },
      { status: 503 },
    );
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id } = await params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = PostBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "A title is required (max 200 characters)." },
      { status: 400 },
    );
  }

  try {
    const post = await updatePost(id, parsed.data);
    if (!post) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true, post });
  } catch {
    return NextResponse.json(
      { error: "Could not save the post. Please retry." },
      { status: 503 },
    );
  }
}

const StatusBody = z.object({
  status: z.enum(["draft", "published"]),
});

// PATCH updates only the publish state — used by the one-click toggle in the
// admin list without resending the whole article.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id } = await params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = StatusBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid status." }, { status: 400 });
  }

  try {
    const post = await setPostStatus(id, parsed.data.status);
    if (!post) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true, post });
  } catch {
    return NextResponse.json(
      { error: "Could not update the post. Please retry." },
      { status: 503 },
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { id } = await params;
  try {
    const removed = await deletePost(id);
    if (!removed) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Could not delete the post. Please retry." },
      { status: 503 },
    );
  }
}