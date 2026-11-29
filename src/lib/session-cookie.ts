// Client-safe constant shared by the server (session.ts) and the browser
// (nav-auth.tsx). Kept in its own module so importing it never drags server-only
// code (next/headers, Prisma) into the client bundle.
export const SESSION_HINT_COOKIE = "cp_signed_in";