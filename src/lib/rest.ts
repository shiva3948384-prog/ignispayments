// Supabase PostgREST client — fetch-based and safe on Cloudflare Workers.
//
// Prisma ships a native query engine that cannot run on Workers, so the edge
// deployment talks to the same Supabase Postgres database through its REST API
// (PostgREST) instead. The service-role key stays server-side (a Worker secret);
// it is never exposed to the browser.
//
// This is intentionally a thin layer: every helper here is a plain `fetch`, so
// the same code runs unchanged under `next dev` (Node) and in the Worker. The
// Prisma-compatible shim in `db-edge.ts` is built on top of it.

export function restBase(): string {
  const url = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  return url ? `${url}/rest/v1` : "";
}

function restKey(): string {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_ANON_KEY ??
    ""
  ).trim();
}

/** True when both the project URL and a server key are present. */
export function restConfigured(): boolean {
  return Boolean(restBase() && restKey());
}

export type RestMethod = "GET" | "POST" | "PATCH" | "DELETE" | "HEAD";

export type RestOptions = {
  method?: RestMethod;
  /** Raw query string without the leading `?`, e.g. `select=id&limit=1`. */
  query?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** Maps to the `Prefer` header (e.g. `return=representation`). */
  prefer?: string;
  signal?: AbortSignal;
};

export class RestError extends Error {
  status: number;
  /** PostgREST/Postgres error code, when the body carried one (e.g. 23505). */
  code?: string;
  /** Raw response body, for debugging. */
  body?: string;
  constructor(status: number, message: string, code?: string, body?: string) {
    super(message);
    this.name = "RestError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export type RestResult<T> = {
  status: number;
  /** The `Content-Range` header (carries the exact count on counts/deletes). */
  contentRange: string | null;
  data: T;
};

/**
 * Call a PostgREST table (or RPC via `rpc/name`) and return the parsed body
 * together with the response status and `Content-Range` header.
 */
export async function restCall<T = unknown>(
  tableOrRpc: string,
  options: RestOptions = {},
): Promise<RestResult<T>> {
  const base = restBase();
  const key = restKey();
  if (!base || !key) {
    throw new RestError(
      500,
      "Supabase REST is not configured (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).",
    );
  }

  const qs = options.query ? `?${options.query.replace(/^\?/, "")}` : "";
  const url = `${base}/${tableOrRpc}${qs}`;

  const headers: Record<string, string> = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
    ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(options.prefer ? { Prefer: options.prefer } : {}),
    ...(options.headers ?? {}),
  };

  const res = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    cache: "no-store",
  });

  const text = await res.text();

  if (!res.ok) {
    let code: string | undefined;
    let message = `PostgREST ${res.status}: ${text.slice(0, 300)}`;
    try {
      const parsed = JSON.parse(text) as { code?: string; message?: string };
      if (parsed?.code) code = parsed.code;
      if (parsed?.message) message = parsed.message;
    } catch {
      /* non-JSON error body */
    }
    throw new RestError(res.status, message, code, text);
  }

  let data: unknown;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }

  return {
    status: res.status,
    contentRange: res.headers.get("content-range"),
    data: data as T,
  };
}

/** Convenience wrapper that returns just the parsed body. */
export async function rest<T = unknown>(
  tableOrRpc: string,
  options: RestOptions = {},
): Promise<T> {
  return (await restCall<T>(tableOrRpc, options)).data;
}

/** Call a PostgREST RPC function with named arguments. */
export async function rpcCall<T = unknown>(
  fn: string,
  args: Record<string, unknown> = {},
): Promise<RestResult<T>> {
  return restCall<T>(`rpc/${fn}`, { method: "POST", body: args });
}

/** Cheap round-trip used by the health/readiness probe. */
export async function restPing(timeoutMs = 4000): Promise<{
  ok: boolean;
  ms: number;
  rows?: number;
  error?: string;
}> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const rows = await rest<unknown[]>("Payment", {
      query: "select=id&limit=1",
      signal: controller.signal,
    });
    return { ok: true, ms: Date.now() - started, rows: Array.isArray(rows) ? rows.length : 0 };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}
