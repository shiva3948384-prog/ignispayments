// Minimal stand-in for the Supabase Storage endpoints used by the blog store.
//
// The browser suite runs fully offline: this serves `.e2e/posts.json` at the
// exact object path the app requests, so `/blog` and `/blog/[slug]` render real
// content without touching Supabase or any real data.

import http from "node:http";
import { readFileSync } from "node:fs";

export function startMockStorage({ port, postsFile }) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let pathname = "/";
      try {
        pathname = new URL(req.url, "http://127.0.0.1").pathname;
      } catch {
        /* ignore */
      }

      if (req.method === "GET" && /\/blog-data\/posts\.json$/.test(pathname)) {
        try {
          const body = readFileSync(postsFile);
          res.writeHead(200, {
            "content-type": "application/json",
            "access-control-allow-origin": "*",
          });
          res.end(body);
        } catch {
          res.writeHead(404, { "content-type": "application/json" });
          res.end('{"statusCode":"404","error":"not_found"}');
        }
        return;
      }

      if (req.method === "POST" || req.method === "PUT" || req.method === "DELETE") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"statusCode":"404","error":"not_found"}');
    });

    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}