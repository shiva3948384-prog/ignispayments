import { NextRequest, NextResponse } from "next/server";

import { isAdmin } from "@/lib/admin-auth";
import { uploadMedia } from "@/lib/supabase-storage";

// POST /api/admin/blog/upload
//
// Accepts a multipart form with a single `file` field and stores it in the
// public `blog-media` bucket, returning the public URL. Used by the blog editor
// for both cover images and inline images.
//
// Admin-only. Image types and a size cap are enforced here, not in the browser,
// so a direct request cannot push arbitrary content.

export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024 * 1024; // 8 MB

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

function id(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid upload." }, { status: 400 });
  }

  const file = form.get("file");
  if (!file || typeof file === "string") {
    return NextResponse.json({ error: "No image was uploaded." }, { status: 400 });
  }

  const ext = EXT[file.type];
  if (!ext) {
    return NextResponse.json(
      { error: "Use a PNG, JPG, WEBP, GIF or AVIF image." },
      { status: 415 },
    );
  }
  if (file.size <= 0 || file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "Images must be smaller than 8 MB." },
      { status: 413 },
    );
  }

  const now = new Date();
  const key = `uploads/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${id()}.${ext}`;

  try {
    const url = await uploadMedia(key, await file.arrayBuffer(), file.type);
    return NextResponse.json({ ok: true, url });
  } catch {
    return NextResponse.json(
      { error: "Upload failed. Please retry." },
      { status: 503 },
    );
  }
}