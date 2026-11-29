"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SESSION_HINT_COOKIE } from "@/lib/session-cookie";

function hasHintCookie(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie
    .split(";")
    .some((c) => c.trim().startsWith(`${SESSION_HINT_COOKIE}=`));
}

/**
 * Auth-dependent nav buttons, rendered on the client from a non-sensitive hint
 * cookie. This keeps the landing and docs pages fully static (and therefore
 * cacheable at the CDN edge), so anonymous traffic never touches the server
 * components or the database. Access control is still enforced by the real
 * signed session cookie on every protected route.
 */
export function NavAuth() {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setSignedIn(hasHintCookie());
  }, []);

  if (signedIn) {
    return (
      <Link className="btn btn-primary btn-sm" href="/dashboard">
        Dashboard
      </Link>
    );
  }

  return (
    <>
      <Link className="btn btn-ghost btn-sm" href="/login">
        Log in
      </Link>
      <Link className="btn btn-primary btn-sm" href="/signup">
        Get API key
      </Link>
    </>
  );
}