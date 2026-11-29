import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isAdmin } from "@/lib/admin-auth";
import { createPost, listAllPosts } from "@/lib/blog";

// Admin blog collection.
//   GET  /api/admin/blog   → every post (drafts included)
//   POST /api/admin/blog   → create a post
//
// The whole surface is hidden (404) unless the operator cookie is valid, which
// matches the rest of /api/admin/*.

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

export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  try {
    return NextResponse.json({ posts: await listAllPosts() });
  } catch {
    return NextResponse.json(
      { error: "Could not load posts. Please retry." },
      { status: 503 },
    );
  }
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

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
    const post = await createPost(parsed.data);
    return NextResponse.json({ ok: true, post });
  } catch {
    return NextResponse.json(
      { error: "Could not save the post. Please retry." },
      { status: 503 },
    );
  }
}