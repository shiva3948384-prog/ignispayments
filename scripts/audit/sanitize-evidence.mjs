// Round 3 evidence sanitizer.
//
//   node scripts/audit/sanitize-evidence.mjs
//
// Copies the raw harness/build logs produced under `.e2e/` into
// `docs/audit/evidence/round3/`, stripping anything that could be a secret.
// The `.e2e/` directory is git-ignored; the sanitized copies are the committed
// evidence. Missing inputs are skipped (and reported) rather than failing, so
// the script can run before every optional suite has completed.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const e2eDir = path.join(root, ".e2e");
const outDir = path.join(root, "docs", "audit", "evidence", "round3");
mkdirSync(outDir, { recursive: true });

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

function sanitize(text) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/Γ£ô/g, "✓")
    .replace(/Γ£ù/g, "✗")
    .replace(/ΓÇö/g, "—")
    .replace(/ΓÇô/g, "–")
    .replace(/gh[pousr]_[A-Za-z0-9]{20,}/g, "ghp_***REDACTED***")
    .replace(/github_pat_[A-Za-z0-9_]{20,}/g, "github_pat_***REDACTED***")
    .replace(/sk-[A-Za-z0-9]{20,}/g, "sk-***REDACTED***")
    .replace(/(SENTRY_AUTH_TOKEN\s*=\s*)\S+/gi, "$1***REDACTED***")
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s/]+(@)/gi, "$1***REDACTED***$2")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "***PRIVATE KEY REDACTED***")
    .replace(/ignis_r3_pw|ignis_test_pw/g, "***REDACTED-PASSWORD***");
}

const logs = [
  ["typecheck.txt", "typecheck.log"],
  ["npm-test.txt", "npm-test.log"],
  ["test-audit.txt", "test-audit.log"],
  ["postgres-test.txt", "postgres-test.log"],
  ["round3-run.txt", "postgres-round3.log"],
  ["build.txt", "build.log"],
  ["cf-build.txt", "cf-build.log"],
  ["browser-e2e.txt", "browser-e2e.log"],
];

let copied = 0;
let skipped = 0;
for (const [src, dest] of logs) {
  const from = path.join(e2eDir, src);
  if (!existsSync(from)) {
    console.log(`skip (missing): ${src}`);
    skipped++;
    continue;
  }
  const sanitized = sanitize(readText(from));
  writeFileSync(path.join(outDir, dest), sanitized, "utf8");
  console.log(`wrote ${path.relative(root, path.join(outDir, dest))}`);
  copied++;
}

const evidenceJson = path.join(e2eDir, "round3-postgres-evidence.json");
if (existsSync(evidenceJson)) {
  copyFileSync(evidenceJson, path.join(outDir, "round3-postgres-evidence.json"));
  console.log("wrote docs/audit/evidence/round3/round3-postgres-evidence.json");
  copied++;
}

console.log(`\n${copied} evidence file(s) written, ${skipped} skipped.`);