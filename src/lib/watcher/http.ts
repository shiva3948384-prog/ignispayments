// Tiny fetch helpers shared by every chain adapter.
// Every request is bounded by an AbortController timeout so a dead node can
// never wedge the watcher loop, and transient failures (429 / 5xx / network)
// are retried with a small linear backoff — public nodes rate-limit freely.

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
    message?: string,
  ) {
    super(message ?? `HTTP ${status} for ${url}`);
    this.name = "HttpError";
  }
}

export type FetchOptions = RequestInit & {
  timeoutMs?: number;
  /** Extra attempts after the first one (default 0). */
  retries?: number;
  /** Base backoff between attempts, multiplied by the attempt number. */
  retryDelayMs?: number;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function httpFetch(url: string, options: FetchOptions = {}): Promise<Response> {
  const { timeoutMs = 15000, retries = 0, retryDelayMs = 500, ...init } = options;

  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < retries) {
        await sleep(retryDelayMs * (attempt + 1));
        attempt++;
        continue;
      }
      return res;
    } catch (err) {
      if (attempt < retries) {
        await sleep(retryDelayMs * (attempt + 1));
        attempt++;
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function getText(url: string, options: FetchOptions = {}): Promise<string> {
  const res = await httpFetch(url, options);
  if (!res.ok) throw new HttpError(res.status, url);
  return (await res.text()).trim();
}

export async function getJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const res = await httpFetch(url, {
    ...options,
    headers: { accept: "application/json", ...(options.headers as Record<string, string>) },
  });
  if (!res.ok) throw new HttpError(res.status, url);
  return (await res.json()) as T;
}

export async function postJson<T>(
  url: string,
  body: unknown,
  options: FetchOptions = {},
): Promise<T> {
  const { headers, ...rest } = options;
  const res = await httpFetch(url, {
    method: "POST",
    body: JSON.stringify(body),
    ...rest,
    headers: {
      "content-type": "application/json",
      ...(headers as Record<string, string>),
    },
  });
  if (!res.ok) throw new HttpError(res.status, url);
  return (await res.json()) as T;
}
