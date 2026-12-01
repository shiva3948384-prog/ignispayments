// FINAL evidence verifier.
//
//   node scripts/audit/verify-evidence.mjs
//
// Reads docs/audit/evidence/final/manifest.json and proves that every listed
// file exists and its SHA-256 still matches. Exits non-zero if anything is
// missing or altered, so the "evidence referenced but absent from the export"
// failure can never recur silently.

import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(root, "docs", "audit", "evidence", "final");
const manifestPath = path.join(dir, "manifest.json");

if (!existsSync(manifestPath)) {
  console.error(`FATAL: ${manifestPath} does not exist; run final-evidence.mjs first.`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
let ok = 0;
let bad = 0;

for (const entry of manifest.files) {
  const file = path.join(dir, entry.file);
  if (!existsSync(file)) {
    console.error(`MISSING ${entry.file}`);
    bad++;
    continue;
  }
  const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
  if (sha256 !== entry.sha256) {
    console.error(`MISMATCH ${entry.file}\n  want ${entry.sha256}\n  got  ${sha256}`);
    bad++;
    continue;
  }
  console.log(`ok ${entry.file}`);
  ok++;
}

console.log(`\n${ok} verified, ${bad} problem(s), ${manifest.files.length} listed.`);
process.exit(bad === 0 ? 0 : 1);
