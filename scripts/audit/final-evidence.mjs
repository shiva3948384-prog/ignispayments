// FINAL evidence exporter.
//
//   node scripts/audit/final-evidence.mjs
//
// Reads the raw PowerShell-captured logs under `.e2e/`, decodes them by BOM,
// normalises the console's mojibake, redacts anything that could be a secret,
// and writes UTF-8 `.txt` copies under `docs/audit/evidence/final/` together
// with a SHA-256 manifest. `.txt` is chosen deliberately: ordinary `*.log`
// stays git-ignored (see .gitignore), so committed evidence can never be
// silently dropped from a source export again.
//
// Missing inputs are reported and skipped, never fabricated.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const e2eDir = path.join(root, ".e2e");
const outDir = path.join(root, "docs", "audit", "evidence", "final");
mkdirSync(outDir, { recursive: true });

/** Decode UTF-16LE / UTF-8(BOM) / UTF-8 bytes to a JS string. */
function readText(file) {
  const buf = readFileSync(file);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString("utf8");
  }
  return buf.toString("utf8");
}

/** Strip secrets and repair the Windows console code-page mojibake. */
function sanitize(text) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/Γ£ô/g, "✓")
    .replace(/Γ£ù/g, "✗")
    .replace(/ΓÇö/g, "—")
    .replace(/ΓÇô/g, "–")
    .replace(/ΓÇª/g, "…")
    .replace(/gh[pousr]_[A-Za-z0-9]{20,}/g, "ghp_***REDACTED***")
    .replace(/github_pat_[A-Za-z0-9_]{20,}/g, "github_pat_***REDACTED***")
    .replace(/sk-[A-Za-z0-9]{20,}/g, "sk-***REDACTED***")
    .replace(/(SENTRY_AUTH_TOKEN\s*=\s*)\S+/gi, "$1***REDACTED***")
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s/]+(@)/gi, "$1***REDACTED***$2")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "***PRIVATE KEY REDACTED***")
    .replace(/ignis_r3_pw|ignis_test_pw/g, "***REDACTED-PASSWORD***");
}

const inputs = [
  ["final-typecheck.txt", "typecheck.txt", "npm run typecheck"],
  ["final-npm-test.txt", "npm-test.txt", "npm test"],
  ["final-test-audit.txt", "test-audit.txt", "npm run test:audit"],
  ["final-postgres-test.txt", "postgres-test.txt", "npm run postgres-test"],
  ["final-postgres-round3.txt", "postgres-round3.txt", "npm run test:postgres:round3"],
  ["final-build.txt", "build.txt", "npm run build"],
  ["final-cf-build.txt", "cf-build.txt", "npm run cf:build"],
  ["final-browser-e2e.txt", "browser-e2e.txt", "npm run e2e:browser"],
  ["final-npm-audit.json", "npm-audit.json", "npm audit --omit=dev --json"],
  ["safe-deploy.txt", "deploy-safe.txt", "npm run cf:deploy (production-safe branch)"],
];

const manifest = [];
let copied = 0;
let skipped = 0;

for (const [src, dest, command] of inputs) {
  const from = path.join(e2eDir, src);
  if (!existsSync(from)) {
    console.log(`skip (missing): ${src}`);
    skipped++;
    continue;
  }
  const text = sanitize(readText(from));
  const out = path.join(outDir, dest);
  writeFileSync(out, text, "utf8");
  const sha256 = createHash("sha256").update(text, "utf8").digest("hex");
  manifest.push({ file: dest, command, bytes: Buffer.byteLength(text), sha256 });
  console.log(`wrote docs/audit/evidence/final/${dest}  (${Buffer.byteLength(text)} bytes)`);
  copied++;
}

// Carry the machine-readable PostgreSQL evidence alongside the logs.
const pgJson = path.join(e2eDir, "round3-postgres-evidence.json");
if (existsSync(pgJson)) {
  const raw = readFileSync(pgJson, "utf8");
  writeFileSync(path.join(outDir, "postgres-round3-evidence.json"), raw, "utf8");
  const sha256 = createHash("sha256").update(raw, "utf8").digest("hex");
  manifest.push({
    file: "postgres-round3-evidence.json",
    command: "npm run test:postgres:round3 (side-effect)",
    bytes: Buffer.byteLength(raw),
    sha256,
  });
  console.log("wrote docs/audit/evidence/final/postgres-round3-evidence.json");
  copied++;
}

const manifestJson = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  files: manifest,
};
writeFileSync(
  path.join(outDir, "manifest.json"),
  JSON.stringify(manifestJson, null, 2) + "\n",
  "utf8",
);

const lines = [
  "# Final evidence manifest",
  "",
  `Generated: ${manifestJson.generatedAt}`,
  `Node ${manifestJson.node} on ${manifestJson.platform}`,
  "",
  "| File | Command | Bytes | SHA-256 |",
  "|---|---|---|---|",
  ...manifest.map((m) => `| \`${m.file}\` | \`${m.command}\` | ${m.bytes} | \`${m.sha256}\` |`),
  "",
  "Verify every entry with `node scripts/audit/verify-evidence.mjs`.",
];
writeFileSync(path.join(outDir, "MANIFEST.md"), lines.join("\n") + "\n", "utf8");

console.log(`\n${copied} evidence file(s) written, ${skipped} skipped.`);
