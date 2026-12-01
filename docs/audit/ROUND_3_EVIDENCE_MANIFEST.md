# Round 3 — Evidence manifest

All committed evidence lives under `docs/audit/evidence/round3/`. Raw harness
output under `.e2e/` is git-ignored; the copies here were produced by
`scripts/audit/sanitize-evidence.mjs`.

## Files, size and SHA-256

| File | Bytes | SHA-256 |
|---|---|---|
| `browser-e2e.log` | 11,329 | `ffb457795b253ec4849b96f5043a97e15955bde41779754e6ed3e5742e9bbc0e` |
| `build.log` | 9,177 | `a0180fed0c4130d835b92378391ccfb892ace2ffc11239ac4ea7efb85cf94ccc` |
| `cf-build.log` | 12,714 | `dd2a70f38f90ec51d5b003121ab0b94477259c8b0aef957649ca8f46083f4e0a` |
| `npm-test.log` | 52,793 | `8a67631f9ac8e0a7397823c3d22ef8d2b2d4c11745336241c08c8d7005344221` |
| `postgres-round3.log` | 7,342 | `e61053b2b200d39e6a1f9aeaf99a5d06e91485419282e8ff7f829823926a63ee` |
| `postgres-test.log` | 2,266 | `6637b079a45edddc127780d9acb289d2ced7c8e6baec9af1334de875b9c7db1b` |
| `round3-postgres-evidence.json` | 677 | `0de93a161951e72ee56472a5c6acf32e6fcedb83d44fa03f247a77c49cae24fc` |
| `test-audit.log` | 37,396 | `b5b7d386d53d2f29fff295a54ca7a09acc3ee27238ba584cfb78ea566a7144b1` |
| `typecheck.log` | 102 | `c4053f05054d4a66ab99a63b76e8e4a6c0711c9523046a9f35d6b9e18c1555db` |

## What each file proves

| File | Proves |
|---|---|
| `typecheck.log` | `tsc --noEmit` exits clean |
| `npm-test.log` | 20/20 main test files, 1,196 assertions |
| `test-audit.log` | 13/13 audit suites, 680 assertions (with per-suite lines) |
| `postgres-test.log` | 52 assertions on the production Prisma baseline |
| `postgres-round3.log` | 152 assertions on the audit-only persistent schema, incl. F-06/F-07/F-08/F-09/F-19/NEW-01/NEW-02 and reconciliation |
| `round3-postgres-evidence.json` | table list, row counts, trial-balance and reconciliation booleans |
| `build.log` | Next.js production build compiles 78 static pages |
| `cf-build.log` | OpenNext/Cloudflare build completes |
| `browser-e2e.log` | 218/218 real-browser assertions, a11y and responsive |

## Sanitization

`scripts/audit/sanitize-evidence.mjs`:

* decodes UTF-16LE/UTF-8 by BOM (PowerShell writes UTF-16LE);
* normalises `Γ£ô`/`Γ£ù` back to ✓/✗;
* redacts `ghp_*`, `github_pat_*`, `sk-*`, `SENTRY_AUTH_TOKEN=…`,
  PostgreSQL URL passwords, and PEM private-key blocks;
* writes UTF-8.

A post-run scan of the evidence directory found **no** `ghp_`, `sk-` (20+),
`ignis_r3_pw`, `ignis_test_pw` or private-key material.

## Reproduce

```
node scripts/audit/sanitize-evidence.mjs
```

Re-running the harnesses overwrites the `.e2e/` inputs; re-run the sanitizer to
refresh the committed copies and their checksums.

## Integrity

The SHA-256 values above are the hashes of the files as committed. If a rerun
changes a log, update this manifest in the same commit.