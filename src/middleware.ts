import { NextRequest, NextResponse } from "next/server";
import { isCrossOriginBlocked, MUTATING_METHODS } from "@/lib/csrf";

// Defence-in-depth middleware for the API surface.
//
//   1. Reject absurdly large mutating bodies before a route parses them. Our
//      JSON requests (invoices, auth, dashboard actions) are all well under
//      1 MiB; a larger body is either a mistake or a memory-exhaustion attempt.
//   2. Reject cross-origin mutations to the cookie-authenticated surfaces
//      (`/api/dashboard/*`, `/api/auth/*`). Requests without an Origin/Referer
//      (server-to-server clients) are allowed — see src/lib/csrf.ts.

const MAX_BODY_BYTES = 1_000_000; // 1 MB

function bodyTooLarge(req: NextRequest): boolean {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) return false;
  const len = Number(req.headers.get("content-length"));
  return Number.isFinite(len) && len > MAX_BODY_BYTES;
}

function isCsrfProtected(pathname: string): boolean {
  return pathname.startsWith("/api/dashboard") || pathname.startsWith("/api/auth");
}

export function middleware(req: NextRequest): NextResponse {
  if (bodyTooLarge(req)) {
    return NextResponse.json(
      { error: "Request body too large." },
      { status: 413, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (isCsrfProtected(req.nextUrl.pathname) && isCrossOriginBlocked(req.method, req.headers)) {
    return NextResponse.json(
      { error: "Cross-origin request blocked." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};