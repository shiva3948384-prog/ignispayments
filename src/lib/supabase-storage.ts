// Minimal Supabase Storage client — server only.
//
// The blog keeps its documents in a private bucket (`blog-data`) and its images
// in a public one (`blog-media`). Doing it this way means no schema migration or
// extra database table is needed, and every call is authenticated with the
// service-role key — so this module must NEVER be imported into client code.

const DATA_BUCKET = "blog-data";
const MEDIA_BUCKET = "blog-media";

function cfg(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase storage is not configured.");
  return { url: url.replace(/\/+$/, ""), key };
}

/** Public URL for an object in the media bucket (safe to put in <img src>). */
export function mediaPublicUrl(key: string): string {
  const { url } = cfg();
  return `${url}/storage/v1/object/public/${MEDIA_BUCKET}/${encodeURI(key)}`;
}

function authHeaders(): Record<string, string> {
  const { key } = cfg();
  return { apikey: key, Authorization: `Bearer ${key}` };
}

/** Read a JSON object from a bucket. Returns null when it does not exist. */
export async function getJsonObject<T>(bucket: string, key: string): Promise<T | null> {
  const { url } = cfg();
  // Cache-buster: storage objects can be CDN-cached; a fresh read must win.
  const res = await fetch(
    `${url}/storage/v1/object/${bucket}/${encodeURI(key)}?t=${Date.now()}`,
    { headers: authHeaders(), cache: "no-store" },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    // Supabase Storage answers a missing object with HTTP 400 and a body that
    // says 404 / NoSuchKey. Treat that as "absent", not as a hard failure.
    if (res.status === 400) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      if (/"statusCode"\s*:\s*"?404"?/.test(detail) || /NoSuchKey|not_found/i.test(detail)) {
        return null;
      }
      throw new Error(`Storage GET ${bucket}/${key} failed (400): ${detail}`);
    }
    throw new Error(`Storage GET ${bucket}/${key} failed (${res.status})`);
  }
  return (await res.json()) as T;
}

/** Create or overwrite an object (upsert). */
export async function putObject(
  bucket: string,
  key: string,
  body: string | Uint8Array | ArrayBuffer,
  contentType: string,
): Promise<void> {
  const { url } = cfg();
  const res = await fetch(`${url}/storage/v1/object/${bucket}/${encodeURI(key)}`, {
    method: "POST",
    headers: {
      ...authHeaders(),
      "content-type": contentType,
      "x-upsert": "true",
      "cache-control": "max-age=60",
    },
    body: body as BodyInit,
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`Storage PUT ${bucket}/${key} failed (${res.status}): ${detail}`);
  }
}

/** Delete an object. Missing objects are treated as already deleted. */
export async function deleteObject(bucket: string, key: string): Promise<void> {
  const { url } = cfg();
  const res = await fetch(`${url}/storage/v1/object/${bucket}/${encodeURI(key)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Storage DELETE ${bucket}/${key} failed (${res.status})`);
  }
}

/** Upload bytes to the public media bucket and return their public URL. */
export async function uploadMedia(
  key: string,
  body: Uint8Array | ArrayBuffer,
  contentType: string,
): Promise<string> {
  await putObject(MEDIA_BUCKET, key, body, contentType);
  return mediaPublicUrl(key);
}

export const BLOG_DATA_BUCKET = DATA_BUCKET;
export const BLOG_MEDIA_BUCKET = MEDIA_BUCKET;