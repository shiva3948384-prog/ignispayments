# IgnisPayments — Lighthouse & Core Web Vitals Report (Round 4)

- **Date:** 2026-11-29
- **Task:** Round 4, Tasks 9 / 10 — real Lighthouse lab audits and Core Web
  Vitals assessment.
- **Tooling:** `lighthouse` + `chrome-launcher` driving **Microsoft Edge**
  (headless), mobile form factor, `throttlingMethod: "simulate"`.
- **Target:** the local **production build** on `http://127.0.0.1:3100` with an
  isolated synthetic database. No production URL was audited.
- **Artifacts:** `.e2e/lighthouse/{home,pricing,about,security,docs,blog,blog-article,support}.{json,html}`
  and `.e2e/lighthouse/summary.json`.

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
npm run e2e:full    # browser suite + Lighthouse; writes .e2e/lighthouse/
```

---

## Deployment Status

- **Deployed this round?** **NO** — lab audits ran against a local build.
- **Live version:** `6976cdda-32bf-4670-be49-abfad6673149` (unchanged).
- **Field/CrUX data:** none collected; INP unclaimed.
- **Rollback:** `docs/deployment/ROLLBACK_PLAN.md`.