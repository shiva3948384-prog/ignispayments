// Shared JSON-RPC helper with multi-endpoint failover.
//
// Cloudflare Worker egress IPs are commonly rate-limited (HTTP 429) by the
// shared public nodes we use for balance reads and sweeping. Relying on a single
// endpoint is what made the admin "gas wallet" card render a dash instead of the
// real BNB balance. Calling each configured endpoint in order, and moving on at
// the first failure, keeps balance reads, sweeps and receipts working.

import { postJson } from "@/lib/watcher/http";

type RpcEnvelope<T> = {
  result?: T;
  error?: { code?: number; message?: string } | null;
};

/**
 * Call a JSON-RPC method, trying each endpoint until one answers.
 *
 * A JSON-RPC-level `error` also advances to the next endpoint — some nodes
 * refuse `eth_call` for a given contract yet will happily serve
 * `eth_getBalance`. Throws the last endpoint's error when every one fails.
 */
export async function rpcCall<T>(
  urls: readonly string[],
  method: string,
  params: unknown[],
): Promise<T> {
  if (urls.length === 0) throw new Error(`No RPC endpoint configured for ${method}`);

  let lastErr: unknown = null;
  for (const url of urls) {
    try {
      const res = await postJson<RpcEnvelope<T>>(url, {
        jsonrpc: "2.0",
        id: 1,
        method,
        params,
      });
      if (res.error) {
        throw new Error(`RPC ${method}: ${res.error.message ?? "error"}`);
      }
      if (res.result === undefined) {
        throw new Error(`RPC ${method}: empty result`);
      }
      return res.result;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error(`RPC ${method}: all endpoints failed`);
}
