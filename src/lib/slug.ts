// URL-safe slug helpers.
//
// Pure and dependency-free so it can run on the server (canonical slugs) and in
// the admin editor's browser bundle (live slug preview) without dragging in any
// server-only module.

/** Lowercase, ASCII, hyphen-separated slug. Always returns something usable. */
export function slugify(input: string): string {
  const base = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90)
    .replace(/-+$/g, "");
  return base || `post-${Date.now().toString(36)}`;
}