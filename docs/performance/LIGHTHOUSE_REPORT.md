# IgnisPayments — Lighthouse & Core Web Vitals Report (Round 4, updated Round 5 & Round 6)

- **Date:** 2026-11-29 (Round 4); updated Round 5
- **Task:** Round 4, Tasks 9 / 10 — real Lighthouse lab audits and Core Web
  Vitals assessment. Round 5 (Task 12) upgrades the runner to **mobile + desktop,
  median of 3 runs** per page (`npm run lighthouse:multi`).
- **Tooling:** `lighthouse` + `chrome-launcher` driving **Microsoft Edge**
  (headless), `throttlingMethod: "simulate"`.
- **Target:** the local **production build** on `http://127.0.0.1:3100` with an
  isolated synthetic database. No production URL was audited.
- **Artifacts:** `.e2e/lighthouse/{page}-{mobile|desktop}[-rN].{json,html}` and
  `.e2e/lighthouse/summary.json`.

> **Lab vs field.** These are **laboratory** measurements on one machine. They
> are **not** field/CrUX data. INP and real-user Core Web Vitals are **not**
> claimed — see §5.

## 1. Final scores (8 pages)

| Page | Performance | Accessibility | Best Practices | SEO |
|---|---:|---:|---:|---:|
| `/` | **100** | **100** | **100** | **100** |
| `/pricing` | **100** | **100** | **100** | **100** |
| `/about` | **100** | **100** | **100** | **100** |
| `/security` | **100** | **100** | **100** | **100** |
| `/docs` | **100** | **100** | **100** | **100** |
| `/blog` | **100** | **100** | **100** | **100** |
| `/blog/e2e-synthetic-article` | **100** | **100** | **100** | **100** |
| `/support` | **100** | **100** | **100** | **100** |

Targets in the brief were Performance ≥95, Accessibility/Best-Practices/SEO =100
where achievable. All four categories hit 100 on every audited page.

## 2. Core Web Vitals & timing metrics (lab, mobile)

| Page | FCP | LCP | CLS | TBT | TTFB | Speed Index | Main-thread |
|---|---:|---:|---:|---:|---:|---:|---:|
| `/` | 983 ms | **983 ms** | **0** | 17 ms | 4 ms | 1069 ms | 1019 ms |
| `/pricing` | 760 ms | **760 ms** | 0.006 | 21 ms | 3 ms | 760 ms | 796 ms |
| `/about` | 758 ms | **758 ms** | 0.010 | 12 ms | 3 ms | 781 ms | 697 ms |
| `/security` | 758 ms | **758 ms** | **0** | 15 ms | 3 ms | 780 ms | 672 ms |
| `/docs` | 948 ms | **948 ms** | 0.059 | 20 ms | 4 ms | 948 ms | 854 ms |
| `/blog` | 778 ms | **778 ms** | **0** | 12 ms | 11 ms | 778 ms | 571 ms |
| `/blog/e2e-synthetic-article` | 716 ms | **716 ms** | **0** | 17 ms | 9 ms | 741 ms | 652 ms |
| `/support` | 758 ms | **758 ms** | **0** | 10 ms | 2 ms | 758 ms | 580 ms |

Lab targets: **LCP ≤ 2.5 s** → worst page is **983 ms**. **CLS ≤ 0.1** → worst
page is **0.059** (`/docs`). TBT is tiny (10–21 ms), so interaction responsiveness
is expected to be good, but TBT is only a proxy for INP.

## 3. Payload analysis

| Metric | Result |
|---|---|
| Unused JavaScript | 0 B on 5 pages; **20,653 B** on `/about`, `/security`, `/docs` (one shared chunk not fully used) |
| Shared JS (build) | ~103 kB first-load shared, 107–116 kB first load per route |
| Third-party scripts | none (`connect-src 'self'`, no analytics/pixel) |
| Render-blocking resources | none flagged (`render-blocking-resources` savings = null/0) |
| Images | inlined coin SVGs on the landing page remove up to 18 image requests |

The 20,653 B of unused JS on three pages is a shared framework chunk that those
routes do not fully exercise; it does not affect the 100 performance score and was
left untouched rather than risk a code-splitting regression this round.

## 4. Before → after (same round)

| State | Accessibility score |
|---|---|
| Initial Round-4 run | **98** on all 8 pages — Lighthouse `heading-order` failed (footer `<h5>`, step `<h4>`) |
| After fix | **100** on all 8 pages — footer `h5→h2`, steps `h4→h3`, `sr-only` section headings on contact/changelog/integrations |

An observed **cold-start outlier** on the first page of one run (Performance 92,
LCP 3261 ms) was traced to an unwarmed Next server, not a site regression. The
audit runner now performs a two-pass server warm-up before measuring; the final
run is stable at Performance 100 with LCP 983 ms.

## 5. Honest limits

- **Laboratory only.** No CrUX/field data exists offline, so **INP is not
  measured** and **no field Core Web Vitals claim is made**.
- One machine, simulated mobile throttling; results vary run-to-run.
- Only the 8 public pages above were audited; authenticated dashboard pages were
  covered by the browser suite, not Lighthouse.
- Automated Lighthouse scores are **not** a WCAG certification (XR-10).

## 6. Reproduction

```sh
# from cryptopay/
npm run e2e:full          # browser suite + Lighthouse (1 run/profile; writes .e2e/lighthouse/)
npm run lighthouse:multi  # mobile + desktop, median of 3 runs per page
```

## 7. Round 5 — multi-run, mobile **and** desktop (median of 3)

The single-run numbers above are kept for history. Round 5 replaced the runner
so that each page is audited **3 times per form factor** and the **median** is
reported, which removes single-run noise. Result: **16/16 page/profile combos**
audited; every category is **100** except the mobile homepage Performance score
of **99.5** (median).

### Mobile (median of 3)

| Page | Performance | A11y | Best-Practices | SEO | LCP | CLS | TBT |
|---|---:|---:|---:|---:|---:|---:|---:|
| `/` | 99.5 | 100 | 100 | 100 | 1087 ms | 0 | 65 ms |
| `/pricing` | 100 | 100 | 100 | 100 | 767 ms | 0.006 | 12 ms |
| `/about` | 100 | 100 | 100 | 100 | 769 ms | 0.010 | 13 ms |
| `/security` | 100 | 100 | 100 | 100 | 767 ms | 0 | 13 ms |
| `/docs` | 100 | 100 | 100 | 100 | 972 ms | 0.059 | 16 ms |
| `/blog` | 100 | 100 | 100 | 100 | 723 ms | 0 | 20 ms |
| `/blog/e2e-synthetic-article` | 100 | 100 | 100 | 100 | 707 ms | 0 | 17 ms |
| `/support` | 100 | 100 | 100 | 100 | 766 ms | 0 | 18 ms |

### Desktop (median of 3)

| Page | Performance | A11y | Best-Practices | SEO | LCP | CLS | TBT |
|---|---:|---:|---:|---:|---:|---:|---:|
| `/` | 100 | 100 | 100 | 100 | 261 ms | 0 | 0 ms |
| `/pricing` | 100 | 100 | 100 | 100 | 220 ms | 0.003 | 0 ms |
| `/about` | 100 | 100 | 100 | 100 | 219 ms | 0.008 | 0 ms |
| `/security` | 100 | 100 | 100 | 100 | 217 ms | 0.001 | 0 ms |
| `/docs` | 100 | 100 | 100 | 100 | 263 ms | 0.009 | 0 ms |
| `/blog` | 100 | 100 | 100 | 100 | 197 ms | 0.001 | 0 ms |
| `/blog/e2e-synthetic-article` | 100 | 100 | 100 | 100 | 197 ms | 0 | 0 ms |
| `/support` | 100 | 100 | 100 | 100 | 219 ms | 0 | 0 ms |

> **Single-run variance (honest note).** The `e2e:full` gate also runs a
> one-run profile, and on a cold local machine the mobile homepage can score
> **99** (TBT ≈ 119 ms) instead of the 99.5 median. That is single-run noise, not
> a regression: the median-of-3 result in the tables above is the authoritative
> figure, and no category on any other page moved.

**Interaction responsiveness.** Desktop TBT is 0 ms and mobile TBT is 12–65 ms.
TBT is a **lab proxy** for responsiveness, **not** INP. **INP remains
`FIELD_DATA_UNAVAILABLE`** — it can only be measured with real users, and no
field/CrUX data exists for this local build. The mobile homepage's 99.5 is the
transparent median of a 65 ms-TBT profile (heaviest landing page); it is recorded
as-is and not rounded up to 100.

### 7.1 Round 5 status

| Item | Status |
|---|---|
| Lab Performance / A11y / Best-Practices / SEO | **RESOLVED_AND_VERIFIED** (mobile + desktop, median of 3) |
| Lab LCP / CLS (Core Web Vitals, lab) | **RESOLVED_AND_VERIFIED** (LCP ≤ 1087 ms; CLS ≤ 0.059) |
| Lab interaction response (TBT proxy) | **RESOLVED_AND_VERIFIED** (TBT ≤ 65 ms) |
| **INP / real-user field CWV** | **FIELD_DATA_UNAVAILABLE** (no CrUX/field data offline) |

## 8. Round 6 — re-verification (median of 3, mobile **and** desktop)

Re-run 2026-11-29 against the local production build. Result: **16/16
page/profile combos** audited; **every** category on **every** page is **100**.

### Mobile (median of 3)

| Page | Performance | A11y | Best-Practices | SEO | LCP | CLS | TBT |
|---|---:|---:|---:|---:|---:|---:|---:|
| `/` | 100 | 100 | 100 | 100 | 945 ms | 0 | 15 ms |
| `/pricing` | 100 | 100 | 100 | 100 | 759 ms | 0.006 | 11 ms |
| `/about` | 100 | 100 | 100 | 100 | 758 ms | 0.010 | 12 ms |
| `/security` | 100 | 100 | 100 | 100 | 759 ms | 0 | 10 ms |
| `/docs` | 100 | 100 | 100 | 100 | 938 ms | 0.059 | 13 ms |
| `/blog` | 100 | 100 | 100 | 100 | 709 ms | 0 | 12 ms |
| `/blog/e2e-synthetic-article` | 100 | 100 | 100 | 100 | 739 ms | 0 | 18 ms |
| `/support` | 100 | 100 | 100 | 100 | 758 ms | 0 | 12 ms |

### Desktop (median of 3)

| Page | Performance | A11y | Best-Practices | SEO | LCP | CLS | TBT |
|---|---:|---:|---:|---:|---:|---:|---:|
| `/` | 100 | 100 | 100 | 100 | 253 ms | 0 | 0 ms |
| `/pricing` | 100 | 100 | 100 | 100 | 209 ms | 0.003 | 0 ms |
| `/about` | 100 | 100 | 100 | 100 | 208 ms | 0.008 | 0 ms |
| `/security` | 100 | 100 | 100 | 100 | 208 ms | 0.001 | 0 ms |
| `/docs` | 100 | 100 | 100 | 100 | 251 ms | 0.009 | 0 ms |
| `/blog` | 100 | 100 | 100 | 100 | 212 ms | 0.001 | 0 ms |
| `/blog/e2e-synthetic-article` | 100 | 100 | 100 | 100 | 212 ms | 0 | 0 ms |
| `/support` | 100 | 100 | 100 | 100 | 209 ms | 0 | 0 ms |

**Raw-vs-rounded (R6-F06).** Lighthouse stores each category as a 0–1 float; the
runner reports `Math.round(score × 100)`. Round 5's mobile-home median was
**99.5** (TBT ≈ 65 ms) and a cold single run could show **99** (TBT ≈ 119 ms).
Round 6's median is **100** (TBT 15 ms): the score crossed the rounding boundary
that Round 5 sat just below. This is lab measurement noise around the 100
boundary, **not** a code change — no application code changed in Round 6 (only
test harnesses). The median-of-3 remains the authoritative figure.

**Suite taxonomy (R6-F05).** The two Lighthouse suites are **not** the same
measurement, which is why the counts differ:

- `npm run lighthouse:multi` → `runs=3`, form factors `{mobile, desktop}`,
  8 pages → **16/16 combos**, median of 3. **Authoritative.**
- `npm run e2e:full` / `npm run verify` → `runs=1`, form factor `{mobile}`,
  8 pages → **8/8 combos**, single run. Smoke-level.

`16/16` and `8/8` are therefore different configurations, not a contradiction.

**Interaction responsiveness unchanged:** desktop TBT 0 ms, mobile TBT 10–18 ms.
**INP / field CWV remain `FIELD_DATA_UNAVAILABLE`.**

---

## Deployment Status

- **Deployed this round?** **NO** (Round 6) — lab audits ran against a local build.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Field/CrUX data:** none collected; **INP `FIELD_DATA_UNAVAILABLE`**.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.