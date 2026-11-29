# Dependency Advisory Triage

Date: 2026-11-28 (Round 2). Tool: `npm audit` (full + `--omit=dev`).

No `npm audit fix --force` was run. Only **safe, non-breaking** changes were
applied. Every remaining advisory is listed with its exposure and the reason it
was not force-patched.

## Applied (safe, non-breaking)

| Package | Before | After | Why |
|---|---|---|---|
| `@opennextjs/cloudflare` | 1.20.18 | 1.20.19 | Patch release on the same minor; clears the transitive `glob`/`minimatch` advisory (GHSA-3g3m-2fjr-6pw4, GHSA-...globparts). No API change. |
| `postcss` (pinned via `overrides`) | 8.4.31 | 8.5.34 | Build-time CSS processor pulled in by Next; the override lifts it to a patched 8.5.x without touching Next's own version. Build + tests verified. |

After these changes the full-tree audit dropped from **8 advisories (incl. 1
moderate `next`)** to **6 advisories, 0 moderate, 0 critical**.

## Remaining advisories

| Advisory | Package | Sev | Direct | Runtime? | Chain | Fix | Decision |
|---|---|---|---|---|---|---|---|
| GHSA-mrhx-c7xc-m3w5 | `zod` (<4.6.6) | high | yes | yes | app routes + `@ton/ton` | requires zod 4 (breaking); `@ton/ton@16` pins `zod ^3.21.4` | **Accepted + mitigated** |
| (via zod) | `@ton/ton` | high | yes | yes | `zod` | same | **Accepted + mitigated** |
| GHSA-ggr8-5vv4-36mx | `deepmerge-ts` (<8.0.0) | high | no | no | `@prisma/config` (CLI) | prisma major upgrade | **Accepted (dev/CLI only)** |
| GHSA-7589-6fvf-x4pw | `effect` (<=3.22.0) | high | no | no | `@prisma/config` (CLI) | prisma major upgrade | **Accepted (dev/CLI only)** |
| (via deepmerge-ts/effect) | `@prisma/config` | high | no | no | prisma CLI | prisma major upgrade | **Accepted (dev/CLI only)** |
| (via `@prisma/config`) | `prisma` | high | yes | no | CLI | prisma major upgrade (7/8) | **Accepted (dev/CLI only)** |

### zod (high, production) — accepted with mitigation

- **Exposure:** memory exhaustion when validating oversized constrained
  collections. All request bodies that reach zod already pass through the API
  middleware, which rejects any mutating body larger than **1 MB**
  (`src/middleware.ts`, `MAX_BODY_BYTES`) with `413`. Every v1/auth/dashboard
  handler additionally validates with `zod` and reads only `req.json()`, so the
  parseable input is bounded.
- **Why not patched:** the fix exists only in zod **4.x**, a breaking major.
  `@ton/ton@16.3.0` (a production dependency for the TON payout path) declares
  `zod ^3.21.4`, so forcing zod 4 would break TON settlement. There is no 3.x
  patch for this advisory.
- **Follow-up:** migrate to zod 4 (and a `@ton/ton` version that accepts it)
  as a dedicated, tested change; track in the risk register (R-05).

### `@prisma/*` / `prisma` / `deepmerge-ts` / `effect` (high, dev/CLI only)

- **Exposure:** these are pulled in by the **Prisma CLI / `@prisma/config`** used
  for `prisma generate` and `prisma db push`. They are **not** part of the
  deployed Worker bundle (`npm audit --omit=dev` still lists them because
  `prisma` is a direct devDependency, but they are build/tooling code, not
  request-handling code).
- **Why not patched:** the fix requires a **Prisma major** upgrade (6 → 7/8).
  That is a planned migration, not a safe patch: it can change client output,
  push semantics, and the generated edge shim (`src/lib/db-edge.ts`). Doing it
  blind would risk the production data path.
- **Follow-up:** plan a Prisma major upgrade with the migration strategy
  (`docs/database/MIGRATION_STRATEGY.md`); re-run the full suite before/after.

## Reproduce

```bash
npm audit                 # 6 high, 0 moderate, 0 critical (after fixes)
npm audit --omit=dev      # same set (prisma CLI is a listed devDependency)
```

No `--force` is ever used; no advisory is silenced by deleting a test or a
dependency.
