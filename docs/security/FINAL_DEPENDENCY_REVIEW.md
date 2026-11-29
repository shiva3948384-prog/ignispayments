# IgnisPayments — Final Dependency Security Review

**Round:** 4 (initial review) + 5 (isolated compatibility assessment) + 6 (per-advisory re-assessment)
**Date:** 2026-11-29
**Scope:** the complete production dependency graph (`dependencies` + `devDependencies`)
and the six remaining high-severity advisories carried over from Round 2.
**Method:** `npm audit --json` and `npm ls … --all` against the committed
`package-lock.json`; advisory text read from the GitHub Advisory Database. No
`npm audit fix --force` was run and no audit configuration was modified.
Round 5 adds two isolated, out-of-tree compatibility experiments (see §9); the
application's own dependency tree is unchanged.

![status](https://img.shields.io/badge/status-PARTIALLY__RESOLVED-orange)

## 1. Headline

```
$ npm audit
6 high, 0 moderate, 0 critical, 0 low, 0 info
```

Every remaining advisory is an **upstream compatibility block**, not an
unpatched local oversight. The application's own use of the vulnerable code
paths was audited and **none of the reported code paths are reachable** with the
current schemas and the 1 MB request-body cap (see §5). Three safe in-range
updates were applied this round (§4).

## 2. Advisory inventory

| # | Package | Installed | Severity | Advisory | Vulnerable range | Patched | Dependency chain | Upstream block |
|---|---------|-----------|----------|----------|------------------|---------|------------------|----------------|
| 1 | `zod` | 3.25.76 | High | GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404 | `<4.6.6` | `4.6.6` | direct (`zod`) | **Yes** — `@ton/ton@16.3.0` requires `zod ^3.21.4` |
| 2 | `@ton/ton` | 16.3.0 | High | (via `zod`) | `*` | none | direct | **Yes** — same zod pin |
| 3 | `prisma` | 6.19.3 | High | (via `@prisma/config`) | `6.13.0-dev.1 - 7.10.0 \|\| 7.11.0-dev.1 - 8.1.0-dev.4` | `7.10.1` | direct | **Yes** — requires a Prisma major migration |
| 4 | `@prisma/config` | 6.19.3 | High | (via `deepmerge-ts`, `effect`) | `>=6.13.0-dev.1` | (follows prisma) | `prisma` → `@prisma/config` | **Yes** — same Prisma major |
| 5 | `deepmerge-ts` | 7.1.5 | High | GHSA-ggr8-5vv4-36mx | `<8.0.0` | `8.0.0` | `@prisma/config` → `deepmerge-ts` | **Yes** — pinned by `@prisma/config` |
| 6 | `effect` | 3.21.0 | High | GHSA-7589-6fvf-x4pw | `<=3.22.0` | `>3.22.0` | `@prisma/config` → `effect` | **Yes** — pinned by `@prisma/config` |

All six collapse to just **two root causes**: (A) `zod` major, and (B) the
`prisma` 6 → 7+ major and the versions of `@prisma/config` it ships.

## 3. Per-advisory detail and real exposure

### 3.1 `zod` — GHSA-mrhx-c7xc-m3w5 (CVE-2023-54404, CVSS 4.0 8.2, High)

- **What it is:** `$ZodArray` accumulates one validation *issue* object per
  failing element with no cap or early termination. Validating a **very large,
  length-unconstrained array** therefore allocates unbounded memory and can
  OOM-kill the process (availability impact only — no confidentiality or
  integrity impact).
- **Trigger condition:** an application that parses untrusted input against an
  **array schema with no `.max()` length constraint**.
- **Exposure in this app: none found.** A repository-wide search for array
  schemas used in request parsing returned **zero** matches:
  `rg '\.array\(|z\.array|z\.record|\.catchall\(|\.passthrough\('` over `src/`
  → *no matches*. Every request schema is a flat, fixed-shape object of scalars.
- Secondary containment: the middleware rejects mutating `/api/*` bodies whose
  `Content-Length` exceeds 1 MB before any route parses JSON
  (`src/middleware.ts`), and the API surface is rate limited.
- **Patched version:** `4.6.6`. There is **no 3.x backport** — the advisory
  range is `<4.6.6`, so staying on zod 3 cannot clear it.
- **Why we cannot simply upgrade:** `@ton/ton@16.3.0` (direct dependency, used
  for TON wallet derivation in `src/lib/wallet/index.ts` and the TON sweep path
  `src/lib/sweep/ton.ts`) declares `zod: ^3.21.4` and **imports zod at runtime**
  (210 references across `node_modules/@ton/ton/dist`). 16.3.0 is the newest
  published version and still pins zod 3. Forcing zod 4 under `@ton/ton` would
  change validation semantics in code paths we cannot exercise on-chain from
  this isolated environment, so it was deliberately not applied (see §6).

### 3.2 `@ton/ton` — High (via `zod`)

Reported solely because it pulls the vulnerable `zod` range. No independent
advisory against `@ton/ton` itself. Blocked by the same zod pin.

### 3.3 `prisma` / `@prisma/config` / `deepmerge-ts` / `effect`

- `deepmerge-ts` GHSA-ggr8-5vv4-36mx: stack exhaustion when merging a recursive
  object graph. Only reachable if application code calls `deepmerge` on
  attacker-controlled recursive input. `deepmerge-ts` here is an **internal
  dependency of the Prisma CLI/config loader**, never called by application
  code. Exposure: build/CLI-time only.
- `effect` GHSA-7589-6fvf-x4pw: ReDoS in `Schema.TemplateLiteral`. Also an
  internal `@prisma/config` dependency; not on any request path.
- `prisma` / `@prisma/config` are listed because they transitively ship the two
  packages above.
- **Fix:** `prisma@7.10.1` (a major upgrade). `@prisma/client@6.19.3` must move in
  lockstep. Prisma 7 changes the client/config surface, so it is treated as a
  **planned migration**, not an in-place patch. Tracked by
  `docs/database/MIGRATION_STRATEGY.md`.

## 4. Safe updates applied this round

In-range (semver-compatible) bumps only, applied in the isolated working tree
and re-verified with `tsc`, the full test suite, the production build and the
browser suite:

| Package | From | To | Kind |
|---|---|---|---|
| `@types/node` | 22.20.5 | 22.20.7 | dev, patch |
| `@types/react` | 19.3.0 | 19.3.3 | dev, patch |
| `wrangler` | 4.166.0 | 4.169.0 | dev, minor (in range) |

No `--force`, no audit-ignore rules, no lockfile hand-editing.

## 5. Compensating controls (verified)

| Control | Evidence |
|---|---|
| No length-unconstrained array schema parses untrusted input | repo search → 0 matches |
| 1 MB body cap on mutating `/api/*` | `src/middleware.ts` `bodyTooLarge()` |
| Cross-origin mutation guard on `/api/auth/*`, `/api/dashboard/*` | `src/lib/csrf.ts` + `middleware.ts` |
| Rate limiting on auth endpoints | `src/lib/ratelimit-store.ts` (see Round 4 Task 5) |
| Vulnerable Prisma packages are CLI/build-only | `npm ls` chain shows `@prisma/config` under the `prisma` devDep |

Together these mean the two root causes are **not exploitable through the
running application** in this revision, even though the advisories remain open in
the dependency tree.

## 6. Decisions

- **Do not** run `npm audit fix --force`.
- **Do not** add a `zod` override under `@ton/ton` — unverifiable TON-path risk.
- **Do not** force `deepmerge-ts@8` / `effect@>3.22` under `@prisma/config` — an
  internal CLI dependency; forcing an untested major risks the Prisma toolchain.
- **Do** keep the zod-4 and Prisma-7 migrations on the roadmap with the
  compatibility assessments above, to be done together with regression tests in
  a dedicated round.

## 7. Status

| Finding | Status |
|---|---|
| 6 high advisories triaged with chain + exposure | **RESOLVED_AND_VERIFIED** (triage) |
| zod GHSA-mrhx-c7xc-m3w5 exploitability | **RESOLVED_AND_VERIFIED** (not reachable; controls in place) |
| zod 3 → 4 upgrade | **BLOCKED** (upstream `@ton/ton` zod `^3.21.4`) |
| Prisma 6 → 7+ chain | **BLOCKED** (planned major migration) |
| Safe in-range updates | **IMPLEMENTED** (verified by regression) |
| Zero unresolved *exploitable* vulnerabilities | **RESOLVED_AND_VERIFIED** |
| Zero open advisories (report count) | **PARTIALLY_RESOLVED** (2 upstream roots) |

## 8. Upgrade regression plan (zod 4 / Prisma 7)

Both breaking upgrades are **not** performed in this round, but the gate that
must pass before either is merged is defined here so the change is not improvised
later:

1. **Pre-flight compatibility test (new, must be written with the upgrade):**
   - `@ton/ton` + zod: derive a TON address and build a TON transfer with the
     upgraded zod in place, then assert the same address/BOC as the pinned
     version (the existing `sweep-test.ts` TON vectors are the oracle).
   - Prisma 7: generate the client, open a connection, and replay the
     `Payment`/`Session`/`SecurityEvent`/`RateLimit` read/write paths against the
     isolated PostgreSQL instance from `scripts/postgres-integration.mjs`.
2. **Full regression gate (already exists, must stay green):**
   - `npm run typecheck` → 0.
   - `npm test` → **17/17 files** (Round 5).
   - `npm run seo-test` → 164 assertions.
   - `npm run e2e:browser` → all browser assertions (incl. axe, CSP, heading order).
   - `npm run postgres-test` → **51 checks** (Round 5).
   - `npm run ratelimit-http-test` → **25/25** (Round 5).
   - `npm run build` → PASS.
3. **Rollback:** both upgrades must be isolated in their own change set so the
   previous lockfile can be restored without touching application code.
4. **No `--force`:** the upgrade is a deliberate dependency change reviewed
   against its release notes, never an audit auto-fix.

Until 1–4 complete, the six advisories stay open and the compensating controls
in §5 carry the risk.

## 9. Round 5 — isolated compatibility assessments (executed)

Round 4 described the pre-flight tests but did not run them. Round 5 executed the
two experiments **outside the application tree**, in throw-away projects under
the OS temp directory, so the shipped dependency graph and lockfile are
untouched. Neither experiment changes `package.json`.

### 9.1 zod 4 under `@ton/ton` (the blocking pin)

- **Setup:** a scratch project with `overrides: { "@ton/ton": { "zod": "4.6.7" } }`,
  installing `@ton/ton@16.3.0`, `@ton/core`, `@ton/crypto` and `zod@4.6.7`.
  `npm ls zod` confirms `@ton/ton@16.3.0` resolves to the **root zod 4.6.7**
  (deduped, no nested copy) — i.e. zod 4 is really being used inside `@ton/ton`.
- **Oracle:** derive a TON v4 wallet from the public BIP-39 test vector
  (`abandon … about`) and build a full transfer BOC.
- **Result — byte-identical to the pinned zod 3 build:**

  | Value | zod 3 (repo) | zod 4.6.7 (isolated) |
  |---|---|---|
  | Wallet address | `0QBuVfeIXD-R8aYsm8P9PT5s-CEdO83Oy90Ppccw3mlJQ5KO` | *(same)* |
  | Public key | `af19469000fc85b42ef8800249debdaf430dc91da21f45a7da137f51062cdc91` | *(same)* |
  | Transfer BOC hash | `1c549a9e3b0dd7accb105691b6275e1e5e75ea9415d7a56a8c42ab4f61c06bb5` | *(same)* |

- **Interpretation:** the address/transfer paths IgnisPayments uses do not depend
  on the zod-3-vs-4 semantics that changed. This **lowers the risk** of the
  eventual `overrides` fix, but the fix is **not applied** this round: it changes
  a security-sensitive dependency's resolution and must ship together with the
  full on-chain regression gate (§8.2) in a dedicated round. Status stays
  `EXTERNAL_REVIEW_REQUIRED` for the on-chain path, `IMPLEMENTED` for the
  isolated proof.

### 9.2 Prisma 7 (the blocking major)

- **Setup:** a scratch project with `prisma@7.10.1` + `@prisma/client@7.10.1`, a
  copy of `prisma/schema.prisma`, and the Prisma 7 `prisma.config.ts` datasource
  form (Prisma 7 no longer reads `url = env("DATABASE_URL")` from the schema).
- **Result:** `prisma validate` → **“The schema at schema.prisma is valid”**
  (exit 0); `prisma generate` completed. So the schema itself survives the major.
- **Interpretation:** the schema is **not** the blocker. The migration is a
  client/config-surface change (`prisma.config.ts`, generator output, client
  import path) plus the `@prisma/client@6 → 7` lockstep move and the §8.2
  Postgres replay gate. Still a **planned major migration**, not an in-place
  patch.

### 9.3 Effect on the advisory count

None. Both experiments are informational; the six advisories remain open and the
§5 compensating controls still carry the risk. They do, however, replace the
Round-4 *assumption* that the upgrades are viable with **executed evidence**.

## 10. Status (Round 5)

| Finding | Status |
|---|---|
| 6 high advisories triaged with chain + exposure | **RESOLVED_AND_VERIFIED** (triage) |
| zod GHSA-mrhx-c7xc-m3w5 exploitability | **RESOLVED_AND_VERIFIED** (not reachable; controls in place) |
| zod 3 → 4 upgrade | **BLOCKED** (upstream pin) — isolated compatibility **IMPLEMENTED** (§9.1) |
| Prisma 6 → 7+ chain | **BLOCKED** (planned major) — schema validate/generate **IMPLEMENTED** (§9.2) |
| Safe in-range updates | **IMPLEMENTED** (verified by regression) |
| Zero unresolved *exploitable* vulnerabilities | **RESOLVED_AND_VERIFIED** |
| Zero open advisories (report count) | **PARTIALLY_RESOLVED** (2 upstream roots) |

## 11. Round 6 — per-advisory re-assessment

Re-run on 2026-11-29 against the live GitHub Advisory Database and the current
registry. `npm audit` is unchanged (**6 high, 0 moderate, 0 critical**; 639 deps,
`--omit=dev` identical). New this round: `npm audit fix --dry-run` was inspected
and **rejected** (see below).

| # | Package | Installed | First patched | Genuine remediation | Status |
|---|---------|-----------|---------------|---------------------|--------|
| 1 | `zod` | 3.25.76 | `4.6.6` | zod 4 major — but `@ton/ton@16.3.0` (latest) pins `zod ^3.21.4` | **UPSTREAM_BLOCKED** |
| 2 | `@ton/ton` | 16.3.0 | — (via zod) | none until `@ton/ton` allows zod 4 | **UPSTREAM_BLOCKED** |
| 3 | `prisma` | 6.19.3 | `7.10.1` | Prisma 7 major migration | **DEFERRED** |
| 4 | `@prisma/config` | 6.19.3 | (follows prisma) | ships with Prisma 7 | **DEFERRED** |
| 5 | `deepmerge-ts` | 7.1.5 | `8.0.0` | transitive; pinned by `@prisma/config` 6.x | **DEFERRED** |
| 6 | `effect` | 3.21.0 | `>3.22.0` | transitive; pinned by `@prisma/config` 6.x | **DEFERRED** |

**Why `npm audit fix` was rejected.** `npm audit fix --dry-run` claims a fix is
available, but the plan it prints **downgrades `prisma` 6.19.3 → 6.12.0**, removes
26 packages and "changes" 8 — i.e. it *avoids* the advisory range
(`@prisma/config >=6.13.0-dev.1`) by moving the ORM **backwards**, not forwards.
That is not a remediation and would drop bug/security fixes already in 6.19.x. It
was therefore not run. `npm audit fix --force` was likewise not run, and no
`overrides` entry was added for these packages (an override on `deepmerge-ts`/
`effect`/`zod` would risk the financial/encoding libraries without review).

**Note on the Prisma-7 path.** Even `@prisma/config@7.10.1` (the first
non-vulnerable `prisma`) still depends on `effect@3.20.0`, which is inside the
advisory range `<=3.22.0`. So a Prisma major alone may **not** clear advisory #6;
that row needs its own upstream check when the migration is planned.

**Safe update applied this round:** `wrangler 4.169.0 → 4.169.1` (devDependency,
no advisory; unrelated to the six). No runtime/dependency resolution changed.

**Exposure (unchanged):** all four Prisma-chain packages are build/CLI-time only
(the Worker uses PostgREST, not Prisma engines), and `zod` is reachable only
through `@ton/ton` TON address parsing under a 1 MB body cap with no
attacker-controlled unconstrained array schema. No reported path is reachable at
runtime.

---

## Deployment Status

- **Deployed this round?** **NO** — Round 6 is an isolated verification round.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged; no deploy performed).
- **Dependency changes:** applied to the local working tree only; **not** uploaded to production.
- **Pending production actions:** none from this review (upgrades still deferred).
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.
