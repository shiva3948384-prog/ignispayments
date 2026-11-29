// Client-side CAPTCHA solver for the HTTP smoke tests.
//
// Mirrors exactly what the browser widget does: fetch a challenge, solve the
// proof of work (and pick the matching icon on the interactive tier), then
// exchange the solution for a one-time result token.

import { createHash } from "node:crypto";

const ATTEMPTS = 30_000_000;

function solvePow(salt, difficulty) {
  const prefix = "0".repeat(difficulty);
  for (let i = 0; i < ATTEMPTS; i++) {
    const hex = createHash("sha256").update(`${salt}:${i}`).digest("hex");
    if (hex.startsWith(prefix)) return String(i);
  }
  throw new Error("could not solve proof of work");
}

/**
 * Obtain a one-time CAPTCHA result token from a running server.
 * @param {string} base e.g. "http://127.0.0.1:3000"
 * @param {"signup"|"login"|"admin"} purpose
 * @returns {Promise<string>}
 */
export async function solveCaptcha(base, purpose) {
  const headers = { "Content-Type": "application/json" };

  const chRes = await fetch(`${base}/api/captcha/challenge`, {
    method: "POST",
    headers,
    body: JSON.stringify({ purpose }),
  });
  const ch = await chRes.json().catch(() => ({}));
  if (!chRes.ok || typeof ch.token !== "string") {
    throw new Error(`captcha challenge failed: ${chRes.status} ${JSON.stringify(ch)}`);
  }

  const counter = solvePow(ch.salt, ch.difficulty);
  const picks =
    ch.mode === "interactive" && Array.isArray(ch.tiles)
      ? [ch.tiles.indexOf(ch.target)]
      : undefined;

  const vRes = await fetch(`${base}/api/captcha/verify`, {
    method: "POST",
    headers,
    body: JSON.stringify({ token: ch.token, counter, picks }),
  });
  const v = await vRes.json().catch(() => ({}));
  if (!vRes.ok || !v.ok || typeof v.token !== "string") {
    throw new Error(`captcha verify failed: ${vRes.status} ${JSON.stringify(v)}`);
  }
  return v.token;
}