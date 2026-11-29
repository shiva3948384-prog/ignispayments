// Blog store.
//
// Posts live in a single JSON document in Supabase Storage (`blog-data`,
// private) rather than a database table, so the feature ships without a schema
// migration. Admin writes are rare and serial, and every mutation is a
// read-modify-write of that one document with a bumped version counter.
//
// Public pages only ever see posts whose status is "published".

import { BLOG_DATA_BUCKET, getJsonObject, putObject } from "./supabase-storage";
import { slugify } from "./slug";

export { slugify };

export type BlogStatus = "draft" | "published";

export type BlogPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  coverImage: string | null;
  tags: string; // comma-separated
  author: string;
  status: BlogStatus;
  seoTitle: string | null;
  seoDescription: string | null;
  publishedAt: string | null; // ISO
  createdAt: string; // ISO
  updatedAt: string; // ISO
};

export type BlogInput = {
  title: string;
  slug?: string;
  excerpt?: string;
  content?: string;
  coverImage?: string | null;
  tags?: string;
  author?: string;
  status?: BlogStatus;
  seoTitle?: string | null;
  seoDescription?: string | null;
  publishedAt?: string | null;
};

type Store = { version: number; posts: BlogPost[] };

const STORE_KEY = "posts.json";

function newId(): string {
  // crypto.randomUUID exists in workers and in Node 19+.
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Estimated reading time in minutes (200 words/min, minimum 1). */
export function readingMinutes(content: string): number {
  const words = content.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

export function tagList(post: BlogPost): string[] {
  return post.tags
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 12);
}

/** A short summary when the author left the excerpt blank. */
export function deriveExcerpt(post: Pick<BlogPost, "excerpt" | "content">): string {
  if (post.excerpt.trim()) return post.excerpt.trim();
  const plain = post.content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > 170 ? `${plain.slice(0, 167).trimEnd()}…` : plain;
}

function iso(value: unknown, fallback: string | null): string | null {
  if (typeof value !== "string" || !value) return fallback;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normalize(raw: unknown): BlogPost | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== "string" || typeof p.slug !== "string" || typeof p.title !== "string") {
    return null;
  }
  const now = new Date().toISOString();
  const status: BlogStatus = p.status === "published" ? "published" : "draft";
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    excerpt: str(p.excerpt),
    content: str(p.content),
    coverImage: typeof p.coverImage === "string" && p.coverImage ? p.coverImage : null,
    tags: str(p.tags),
    author: str(p.author, "IgnisPayments") || "IgnisPayments",
    status,
    seoTitle: typeof p.seoTitle === "string" && p.seoTitle ? p.seoTitle : null,
    seoDescription:
      typeof p.seoDescription === "string" && p.seoDescription ? p.seoDescription : null,
    publishedAt: iso(p.publishedAt, status === "published" ? now : null),
    createdAt: iso(p.createdAt, now) as string,
    updatedAt: iso(p.updatedAt, now) as string,
  };
}

async function readStore(): Promise<Store> {
  const raw = await getJsonObject<Store>(BLOG_DATA_BUCKET, STORE_KEY);
  if (!raw || !Array.isArray(raw.posts)) return { version: 0, posts: [] };
  return {
    version: Number.isFinite(Number(raw.version)) ? Number(raw.version) : 0,
    posts: raw.posts.map(normalize).filter((p): p is BlogPost => p !== null),
  };
}

async function writeStore(store: Store): Promise<void> {
  await putObject(
    BLOG_DATA_BUCKET,
    STORE_KEY,
    JSON.stringify({ version: store.version, posts: store.posts }),
    "application/json",
  );
}

function newestFirst(a: BlogPost, b: BlogPost): number {
  return (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt);
}

function uniqueSlug(base: string, posts: BlogPost[], ignoreId?: string): string {
  const taken = new Set(
    posts.filter((p) => p.id !== ignoreId).map((p) => p.slug.toLowerCase()),
  );
  let slug = slugify(base);
  if (!taken.has(slug)) return slug;
  for (let i = 2; i < 500; i++) {
    const next = `${slug}-${i}`;
    if (!taken.has(next)) return next;
  }
  return `${slug}-${Date.now().toString(36)}`;
}

// ---------------------------------------------------------------------------
// public reads
// ---------------------------------------------------------------------------

/** Published posts, newest first. Never throws — returns [] on storage errors. */
export async function listPublished(): Promise<BlogPost[]> {
  try {
    const store = await readStore();
    return store.posts.filter((p) => p.status === "published").sort(newestFirst);
  } catch {
    return [];
  }
}

export async function getPublishedBySlug(slug: string): Promise<BlogPost | null> {
  try {
    const store = await readStore();
    const key = slug.toLowerCase();
    return (
      store.posts.find((p) => p.status === "published" && p.slug.toLowerCase() === key) ??
      null
    );
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// admin reads + writes
// ---------------------------------------------------------------------------

/** Every post (drafts included), newest first. */
export async function listAllPosts(): Promise<BlogPost[]> {
  const store = await readStore();
  return [...store.posts].sort(newestFirst);
}

export async function getPostById(id: string): Promise<BlogPost | null> {
  const store = await readStore();
  return store.posts.find((p) => p.id === id) ?? null;
}

export async function createPost(input: BlogInput): Promise<BlogPost> {
  const store = await readStore();
  const now = new Date().toISOString();
  const status: BlogStatus = input.status === "published" ? "published" : "draft";
  const post: BlogPost = {
    id: newId(),
    slug: uniqueSlug(input.slug?.trim() || input.title, store.posts),
    title: input.title.trim(),
    excerpt: (input.excerpt ?? "").trim(),
    content: input.content ?? "",
    coverImage: input.coverImage?.trim() || null,
    tags: (input.tags ?? "").trim(),
    author: (input.author ?? "").trim() || "IgnisPayments",
    status,
    seoTitle: input.seoTitle?.trim() || null,
    seoDescription: input.seoDescription?.trim() || null,
    publishedAt:
      status === "published"
        ? iso(input.publishedAt, now) ?? now
        : iso(input.publishedAt, null),
    createdAt: now,
    updatedAt: now,
  };
  store.posts.push(post);
  store.version += 1;
  await writeStore(store);
  return post;
}

export async function updatePost(id: string, input: BlogInput): Promise<BlogPost | null> {
  const store = await readStore();
  const idx = store.posts.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  const prev = store.posts[idx];
  const now = new Date().toISOString();
  const status: BlogStatus = input.status === "published" ? "published" : "draft";
  const publishedAt =
    status === "published"
      ? iso(input.publishedAt, prev.publishedAt) ?? now
      : iso(input.publishedAt, prev.publishedAt);

  const post: BlogPost = {
    ...prev,
    slug: uniqueSlug(input.slug?.trim() || input.title, store.posts, id),
    title: input.title.trim(),
    excerpt: (input.excerpt ?? "").trim(),
    content: input.content ?? "",
    coverImage: input.coverImage?.trim() || null,
    tags: (input.tags ?? "").trim(),
    author: (input.author ?? "").trim() || "IgnisPayments",
    status,
    seoTitle: input.seoTitle?.trim() || null,
    seoDescription: input.seoDescription?.trim() || null,
    publishedAt,
    updatedAt: now,
  };
  store.posts[idx] = post;
  store.version += 1;
  await writeStore(store);
  return post;
}

export async function setPostStatus(id: string, status: BlogStatus): Promise<BlogPost | null> {
  const store = await readStore();
  const idx = store.posts.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  const prev = store.posts[idx];
  const now = new Date().toISOString();
  const post: BlogPost = {
    ...prev,
    status,
    publishedAt:
      status === "published" ? prev.publishedAt ?? now : prev.publishedAt,
    updatedAt: now,
  };
  store.posts[idx] = post;
  store.version += 1;
  await writeStore(store);
  return post;
}

export async function deletePost(id: string): Promise<boolean> {
  const store = await readStore();
  const next = store.posts.filter((p) => p.id !== id);
  if (next.length === store.posts.length) return false;
  store.posts = next;
  store.version += 1;
  await writeStore(store);
  return true;
}