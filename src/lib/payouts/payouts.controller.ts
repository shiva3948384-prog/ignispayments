// PROPOSED — Mass Payouts HTTP controller (Part 1B). NOT wired.
//
// Framework-agnostic: uses the Web `Request`/`Response` standard, so the same
// handlers plug into a Next.js route handler, a Worker, or a small Node server.
// Authentication is injected (`auth`) so this module does not duplicate the
// existing API-key middleware.
//
//   POST /v1/payouts/estimate   -> controller.estimate(req)
//   POST /v1/payouts/batch      -> controller.createBatch(req)   (Idempotency-Key)
//   GET  /v1/payouts/:batch_id  -> controller.getBatch(req, batchId)

import { ApiError } from "./types";
import type { PayoutsService } from "./payouts.service";

export interface AuthContext {
  merchantId: string;
}

export interface PayoutsControllerDeps {
  auth(req: Request): Promise<AuthContext | null>;
  service: PayoutsService;
}

/** BigInt-safe JSON (money is bigint on the money path). */
function jsonSafe(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(jsonSafe(body)), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return jsonResponse(
      { error: err.code, message: err.message, details: err.details },
      err.status,
    );
  }
  return jsonResponse({ error: "INTERNAL_ERROR" }, 500);
}

export function createPayoutsController(deps: PayoutsControllerDeps) {
  return {
    async estimate(req: Request): Promise<Response> {
      const auth = await deps.auth(req);
      if (!auth) return jsonResponse({ error: "UNAUTHORIZED" }, 401);
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ error: "INVALID_JSON" }, 400);
      }
      try {
        return jsonResponse(await deps.service.estimate(auth.merchantId, body));
      } catch (err) {
        return errorResponse(err);
      }
    },

    async createBatch(req: Request): Promise<Response> {
      const auth = await deps.auth(req);
      if (!auth) return jsonResponse({ error: "UNAUTHORIZED" }, 401);
      const idempotencyKey = req.headers.get("idempotency-key") ?? "";
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ error: "INVALID_JSON" }, 400);
      }
      try {
        const { batch, replayed } = await deps.service.createBatch(
          auth.merchantId,
          body,
          idempotencyKey,
        );
        return jsonResponse({ ...batch, replayed }, replayed ? 200 : 201);
      } catch (err) {
        return errorResponse(err);
      }
    },

    async getBatch(req: Request, batchId: string): Promise<Response> {
      const auth = await deps.auth(req);
      if (!auth) return jsonResponse({ error: "UNAUTHORIZED" }, 401);
      if (!batchId) return jsonResponse({ error: "BATCH_ID_REQUIRED" }, 400);
      try {
        return jsonResponse(await deps.service.getBatch(auth.merchantId, batchId));
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}