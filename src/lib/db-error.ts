// Shared helpers for recognising database errors across both data layers.
//
// The Node/watcher path uses Prisma (which raises `PrismaClientKnownRequestError`
// with codes like `P2002`); the edge path uses PostgREST, which surfaces the raw
// Postgres SQLSTATE (e.g. `23505` for a unique violation). Call sites only care
// whether the failure was a duplicate-key violation, so they share this helper
// instead of importing Prisma just to `instanceof`-check it.

type ErrorLike = { code?: unknown; name?: unknown; message?: unknown };

/** True for a unique-constraint violation from either Prisma or PostgREST. */
export function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as ErrorLike;
  if (e.code === "P2002" || e.code === "23505") return true;
  if (e.name === "PrismaClientKnownRequestError" && e.code === "P2002") return true;
  // Fallback: match the Postgres/Prisma duplicate-key message.
  return typeof e.message === "string" && /duplicate key|unique constraint/i.test(e.message);
}
