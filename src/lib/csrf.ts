// Cross-origin request rejection for cookie-authenticated APIs.
//
// The merchant session cookie is `SameSite=Lax`, so a cross-site POST already
// arrives without it. This is defence-in-depth: even if a cookie is somehow
// sent, a mutating request whose `Origin`/`Referer` is a different host is
// rejected. It is deliberately permissive for non-browser callers (no Origin and
// no Referer) — server-to-server integrations and CLIs are unaffected.
//
// Kept as a pure function so it can be unit-tested without a server.

export const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type HeaderReader = { get(name: string): string | null };

function originOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Returns true when a cross-origin mutating request should be blocked.
 *
 * Rules:
 *   * safe methods (GET/HEAD/OPTIONS) are never blocked;
 *   * if neither Origin nor Referer is present, allow (non-browser client);
 *   * otherwise the request host must equal the source host, or be its `www.`
 *     alias (the edge permanently redirects `www` → apex, so both are valid).
 */
export function isCrossOriginBlocked(method: string, headers: HeaderReader): boolean {
  if (!MUTATING_METHODS.has(method.toUpperCase())) return false;

  const hostHeader = headers.get("host") ?? headers.get("x-forwarded-host");
  if (!hostHeader) return false;
  const host = hostHeader.toLowerCase().split(":")[0];

  const origin = headers.get("origin");
  const referer = headers.get("referer");
  const source = origin ? originOf(origin) : referer ? originOf(referer) : null;

  // Non-browser caller: no cross-site risk signal.
  if (!source) return false;

  const sourceHost = source.split(":")[0];
  const allowed = new Set([host, `www.${host}`, host.replace(/^www\./, "")]);
  return !allowed.has(sourceHost);
}
