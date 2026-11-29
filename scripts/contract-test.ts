// API-contract & security-header tests — offline.
//
//   npx tsx scripts/contract-test.ts   (or: npm run contract-test)
//
// Keeps the published OpenAPI document in sync with the routes that actually
// exist, ensures no internal/admin endpoint leaks into public docs, and checks
// the security headers/CSP declared in next.config.mjs.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = path.join(root, "src", "app", "api");

/** Every route.ts under a directory, converted from file path to URL path. */
function routeFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) routeFiles(full, acc);
    else if (entry.name === "route.ts") acc.push(full);
  }
  return acc;
}

function toUrlPath(file: string): string {
  const rel = path.relative(path.join(root, "src", "app"), path.dirname(file));
  const parts = rel.split(path.sep).map((p) => p.replace(/^\[(\.\.\.)?(.+)\]$/, "{$2}"));
  return "/" + parts.join("/");
}

function httpMethods(file: string): string[] {
  const src = readFileSync(file, "utf8");
  const re = /export\s+(?:const|async\s+function|function)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) found.add(m[1]);
  return [...found].sort();
}

function main(): void {
  // ---- OpenAPI -------------------------------------------------------------
  console.log("OpenAPI contract");
  const specPath = path.join(root, "public", "openapi.json");
  check("openapi.json exists", existsSync(specPath));
  const spec = JSON.parse(readFileSync(specPath, "utf8"));
  check("OpenAPI 3.x", String(spec.openapi).startsWith("3."));
  check("info.version present", typeof spec.info?.version === "string");
  check("ApiKey security scheme declared", !!spec.components?.securitySchemes?.ApiKey);

  const v1Files = routeFiles(path.join(apiRoot, "v1"));
  const expected: Record<string, string[]> = {};
  for (const f of v1Files) expected[toUrlPath(f)] = httpMethods(f);

  const specPaths: string[] = Object.keys(spec.paths);
  check("no admin endpoint documented", specPaths.every((p) => !p.includes("/admin")));

  // Every implemented v1 route must be documented.
  for (const [url, methods] of Object.entries(expected)) {
    check(`documented: ${url}`, specPaths.includes(url));
    const documented = spec.paths[url] ? Object.keys(spec.paths[url]) : [];
    for (const method of methods) {
      check(`  ${method} ${url}`, documented.includes(method.toLowerCase()));
    }
  }

  // Every documented path must map to a real route (no invented endpoints).
  for (const p of specPaths) {
    check(`documented path exists as a route: ${p}`, !!expected[p]);
  }

  // ---- security headers / CSP ---------------------------------------------
  console.log("security headers & CSP");
  const cfg = readFileSync(path.join(root, "next.config.mjs"), "utf8");
  check("CSP script-src-attr 'none'", cfg.includes("script-src-attr 'none'"));
  check("CSP frame-ancestors 'none'", cfg.includes("frame-ancestors 'none'"));
  check("CSP object-src 'none'", cfg.includes("object-src 'none'"));
  check("CSP base-uri 'self'", cfg.includes("base-uri 'self'"));
  check("CSP form-action 'self'", cfg.includes("form-action 'self'"));
  check("CSP upgrade-insecure-requests", cfg.includes("upgrade-insecure-requests"));
  check("header X-Content-Type-Options", cfg.includes('"X-Content-Type-Options"'));
  check("header X-Frame-Options", cfg.includes('"X-Frame-Options"'));
  check("header Referrer-Policy", cfg.includes('"Referrer-Policy"'));
  check("header Permissions-Policy", cfg.includes('"Permissions-Policy"'));
  check("header Strict-Transport-Security", cfg.includes('"Strict-Transport-Security"'));

  // ---- middleware (CSRF) ---------------------------------------------------
  console.log("CSRF middleware");
  const mwPath = path.join(root, "src", "middleware.ts");
  check("middleware exists", existsSync(mwPath));
  const mw = readFileSync(mwPath, "utf8");
  check("middleware matches the API surface", mw.includes("/api/:path*"));
  check("middleware guards dashboard API", mw.includes("/api/dashboard"));
  check("middleware guards auth API", mw.includes("/api/auth"));
  check("middleware uses the csrf helper", mw.includes("isCrossOriginBlocked"));
  check("middleware enforces a body-size cap", mw.includes("MAX_BODY_BYTES"));

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
