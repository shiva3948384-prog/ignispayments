# Content-Security-Policy — Round 4, Round 5 & Round 6 Evaluation

**Date:** 2026-11-29 (Round 4 evaluation; Round 5 update below)
**Scope:** evaluate a nonce-based or hash-based CSP against the current Next.js
15 App Router build, implement only safe improvements, and prove in a real
browser that the shipped policy does not break legitimate functionality.

> **Round 5 update:** the safe directive split proposed in §8 of Round 4 was
> **implemented and verified**. `style-src` no longer allows `'unsafe-inline'`;
> a new `style-src-attr 'unsafe-inline'` covers only React's inline
> `style={{...}}` attributes. See §9.

## 1. Current policy (production — after Round 5)

Defined in `next.config.mjs` and applied to every response in production only
(`next dev` keeps its Fast Refresh requirements):

```
default-src 'self';
script-src 'self' 'unsafe-inline';
script-src-attr 'none';
style-src 'self';
style-src-attr 'unsafe-inline';
img-src 'self' data: blob: https://*.supabase.co;
font-src 'self' data:;
connect-src 'self';
form-action 'self';
base-uri 'self';
frame-src 'none';
worker-src 'self';
manifest-src 'self';
object-src 'none';
frame-ancestors 'none';
upgrade-insecure-requests
```

Additional headers: `nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: strict-origin-when-cross-origin`, COOP/CORP `same-origin`,
`Permissions-Policy` (camera/mic/geo/payment/usb/serial/hid off),
`X-XSS-Protection: 0`, HSTS `max-age=63072000; includeSubDomains`,
`X-Powered-By` removed.

## 2. Directive-by-directive findings

| Item | Present? | Assessment |
|---|---|---|
| `unsafe-eval` | **No** | Good. No `eval()`/`new Function()` in `src/` (repo search: 0 matches). |
| `unsafe-inline` (scripts) | **Yes** | Required by Next.js's inline hydration bootstrap (`self.__next_f.push(...)`). |
| `unsafe-inline` (styles) | **Elements: No / Attr: Yes** | Round 5 split `style-src` (inline <style> elements blocked) from `style-src-attr` (keeps `'unsafe-inline'` only for React inline style attributes). |
| Inline scripts | Next bootstrap only | No hand-written inline `<script>` in `src/`. |
| Third-party scripts | **None** | `connect-src 'self'`, no analytics/pixel scripts. |
| Unnecessary origins | **None** | `img-src` allows `*.supabase.co` only because blog cover/inline images are stored there. |
| `script-src-attr 'none'` | **Yes** | Blocks all inline event-handler attributes (`onclick=`, `onerror=`), the main stored-XSS execution vector. |
| `object-src`, `base-uri`, `frame-ancestors` | **Yes** | All locked down; clickjacking and base-tag injection blocked. |

## 3. Nonce-based CSP — evaluation

A nonce CSP is technically possible with the App Router:

1. Generate a random nonce per request in `middleware.ts`.
2. Emit `Content-Security-Policy: script-src 'self' 'nonce-<x>' 'strict-dynamic'`.
3. Pass the nonce to Next via a request header so its bootstrap script gets it.

**Why it was not adopted:**

- **It forces dynamic rendering.** A per-request nonce cannot be embedded in
  statically prerendered HTML. The build currently prerenders 20+ routes
  (`next build` output: `○ (Static)`), which is the main reason the site is fast
  and cacheable at the edge. Adopting nonces would convert those pages to
  dynamic SSR, increasing TTFB and origin load and undermining the Core Web
  Vitals work in this round.
- **It moves the security boundary into middleware** that must run on every
  request, adding a new failure mode (a middleware miss = broken hydration).
- The residual XSS vector it would close is **inline `<script>` injection**.
  That vector is already narrow here: there is no `dangerouslySetInnerHTML`
  fed by user input. The two call sites are (a) JSON-LD built from static data
  with `<` escaped, and (b) a hard-coded coin-SVG map that returns `null` for
  unknown keys. React escapes all other output.

## 4. Hash-based CSP — evaluation

Hashing the Next.js bootstrap is **not viable**: the inline script embeds
per-page serialized React Server Component data, so its hash changes per page
and per build. Maintaining a build-time hash manifest for every route would be
brittle and would still break on any dynamic content. Rejected.

## 5. Safe improvement shipped this round

- The browser suite now **asserts the policy itself** and proves non-breakage:
  - CSP header present, no `unsafe-eval`, no wildcard script source;
  - `script-src-attr 'none'`, `object-src 'none'`, `frame-ancestors 'none'`,
    `base-uri 'self'` all present;
  - `nosniff`, `DENY`, strict referrer, Permissions-Policy, COOP, HSTS present;
  - `X-Powered-By` absent;
  - **zero browser CSP-violation console messages** while navigating all public,
    auth, dashboard, blog and 404 pages.
- All 213 browser assertions pass with the policy active (Round 4 final run).
- **Round 5:** two assertions were added for the `style-src` split (215 at that
  point); two accessibility live-region/no-dialog assertions followed, so the
  suite reached **217/217** with the tightened policy (see §8).
- **Round 6:** one assertion was added for inline-script **provenance** (§10), so
  the final suite is **218/218**, still **0 CSP violations**.

## 7. Status

| Item | Status |
|---|---|
| CSP evaluated (nonce + hash) | **RESOLVED_AND_VERIFIED** (evaluation) |
| Browser verification that CSP does not break functionality | **RESOLVED_AND_VERIFIED** (218/218, 0 violations) |
| `unsafe-inline` removal (styles) | **RESOLVED_AND_VERIFIED** (Round 5 `style-src` split) |
| `unsafe-inline` removal (scripts) | **PARTIALLY_RESOLVED** (blocked by Next static rendering; `script-src-attr 'none'` mitigates) |

## 8. Round 5 increment — `style-src` / `style-src-attr` split (implemented & verified)

Round 4 flagged that `style-src 'self' 'unsafe-inline'` also allowed inline
`<style>` **elements**, which nothing in the app needs. Round 5 split the
directive:

```
style-src 'self';               /* inline <style> elements blocked */
style-src-attr 'unsafe-inline'; /* only React style={{...}} attributes allowed */
```

This is a strict, low-risk tightening: React's inline `style={{...}}` attributes
are governed by `style-src-attr`, so dynamic colors/layout in the coin table and
other component tweaks keep working, while any injected inline `<style>` block
is now refused.

**Verification (real production build, real browser):**

- `next build` PASS with the new header.
- The browser suite was extended with two assertions:
  `CSP style-src forbids inline style elements` and
  `CSP keeps inline style attributes scoped`.
- Full browser run: **217/217 assertions pass** (218/218 after Round 6),
  including
  **`no CSP violations while browsing`** across every public, auth, dashboard,
  blog and 404 page — so no page depends on an inline `<style>` element.
- TypeScript clean; the full unit suite (17 files) green.

Because rendering was unchanged and zero violations were raised, the increment is
**kept**. If any future page needs an inline `<style>` element it must move to a
stylesheet; the browser suite will fail loudly rather than silently allow it.

## 9. Decision

Keep the policy, now with the `style-src` split. It is strict where it matters
(`script-src-attr 'none'`, inline `<style>` elements blocked, no eval, no
third-party origins, no framing) while preserving static rendering and caching.
A nonce CSP for scripts remains a deliberate **deferral tied to a performance
trade-off**, not an oversight. Revisit only alongside a broader architecture
decision to make the public site dynamic.

## 10. Round 6 — inline-script provenance guard

The remaining `script-src 'unsafe-inline'` had only ever been justified
*indirectly* (zero violations). Round 6 makes the justification **structural and
regression-tested**.

**Static scan of the production build.** All **22** built HTML documents under
`.next/server/app/` were parsed for inline `<script>` tags (tags without `src`):
**464** inline scripts total = **440** Next.js RSC hydration bootstrap
(`self.__next_f.push(...)`) + **24** `application/ld+json` data blocks +
**0** others. In other words, the production build contains **no app-authored
inline executable JavaScript**; every executable inline script is Next's own
framework bootstrap.

**Browser guard (added).** `scripts/e2e-browser.mjs` now, on each of the **14**
public pages, enumerates `script:not([src])` in the live DOM and records a
failure unless each script is either (a) text containing `__next_f`, or (b) a
`type="application/ld+json"` block whose text parses as JSON. One aggregate
assertion (`inline scripts are only Next bootstrap or static JSON-LD`) fails if
any page introduces another inline script. The suite is now **218/218**.

**Why nonce/hash are still not adopted (re-confirmed):**

- **Nonce** must be unique per response, which forces every page to be rendered
  dynamically (or revalidated) on each request — losing the static/edge caching
  the public site relies on, with a measurable LCP/TTFB cost. Not worth it while
  the only inline script is the framework bootstrap.
- **Hash** cannot be applied reliably: the RSC payload is streamed as many
  per-page, per-build `__next_f` chunks (440 across 22 documents) whose exact
  bytes change between builds and routes, so a static `script-src
  'sha256-...'` list is not maintainable. A hash CSP would also need
  `'strict-dynamic'`, which is itself a broad relaxation.

**Decision:** keep `script-src 'self' 'unsafe-inline'` with `script-src-attr
'none'`, now backed by the provenance guard. This issue stays
`PARTIALLY_RESOLVED` (not closed) until a nonce/hash approach is affordable.

- Full browser run after the guard: **218/218**, **0 CSP violations**.

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — policy changes are local only.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
