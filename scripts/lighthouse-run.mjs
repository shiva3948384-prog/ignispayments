// Real Lighthouse lab audits against the LOCAL production build.
//
// Runs headless Microsoft Edge via chrome-launcher and saves JSON + HTML reports
// under `.e2e/lighthouse/`. Every page/profile is audited `runs` times and the
// **median** is reported, so a single noisy run cannot flatter (or sink) the
// result.
//
// These are *laboratory* measurements only. No field/CrUX data is available
// offline, so INP and real-user Core Web Vitals are explicitly NOT claimed (INP
// is reported as FIELD_DATA_UNAVAILABLE; TBT is the lab proxy).

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// Lighthouse is published as an ES module; `require()` returns the module
// namespace, so the callable lives on `.default`.
const lighthouseModule = require("lighthouse");
const lighthouse = lighthouseModule.default ?? lighthouseModule;
const chromeLauncher = require("chrome-launcher");

const EDGE =
  process.env.E2E_BROWSER_PATH ||
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

export const PAGES = [
  ["home", "/"],
  ["pricing", "/pricing"],
  ["about", "/about"],
  ["security", "/security"],
  ["docs", "/docs"],
  ["blog", "/blog"],
  ["blog-article", "/blog/e2e-synthetic-article"],
  ["support", "/support"],
];

function num(lhr, id) {
  const v = lhr.audits[id]?.numericValue;
  return typeof v === "number" ? Math.round(v) : null;
}

function extract(lhr) {
  const scores = {};
  for (const [k, v] of Object.entries(lhr.categories)) {
    scores[k] = v.score === null ? null : Math.round(v.score * 100);
  }
  const metrics = {
    fcp_ms: num(lhr, "first-contentful-paint"),
    lcp_ms: num(lhr, "largest-contentful-paint"),
    cls: (() => {
      const v = lhr.audits["cumulative-layout-shift"]?.numericValue;
      return typeof v === "number" ? Number(v.toFixed(3)) : null;
    })(),
    tbt_ms: num(lhr, "total-blocking-time"),
    ttfb_ms: num(lhr, "server-response-time"),
    speed_index_ms: num(lhr, "speed-index"),
    mainthread_ms: num(lhr, "mainthread-work-breakdown"),
    unused_js_bytes: lhr.audits["unused-javascript"]?.details?.overallSavingsBytes ?? null,
    render_blocking_ms: lhr.audits["render-blocking-resources"]?.details?.overallSavingsMs ?? null,
  };
  return { scores, metrics };
}

function median(values) {
  const nums = values.filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  if (nums.length % 2 === 1) return nums[mid];
  const avg = (nums[mid - 1] + nums[mid]) / 2;
  return Number.isInteger(avg) ? avg : Number(avg.toFixed(3));
}

function medianOfRuns(runs) {
  const scores = {};
  for (const key of ["performance", "accessibility", "best-practices", "seo"]) {
    scores[key] = median(runs.map((r) => r.scores[key]));
  }
  const metrics = {};
  for (const key of Object.keys(runs[0].metrics)) {
    metrics[key] = median(runs.map((r) => r.metrics[key]));
  }
  return { scores, metrics, runs: runs.map((r) => ({ scores: r.scores, metrics: r.metrics })) };
}

function configFor(formFactor) {
  if (formFactor === "desktop") {
    return {
      formFactor: "desktop",
      screenEmulation: { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false },
      throttlingMethod: "simulate",
      throttling: {
        rttMs: 40,
        throughputKbps: 10 * 1024,
        cpuSlowdownMultiplier: 1,
        requestLatencyMs: 0,
        downloadThroughputKbps: 0,
        uploadThroughputKbps: 0,
      },
    };
  }
  return {
    formFactor: "mobile",
    screenEmulation: { mobile: true, width: 390, height: 844, deviceScaleFactor: 3, disabled: false },
    throttlingMethod: "simulate",
  };
}

/**
 * @param {{ baseUrl: string, outDir: string, runs?: number, formFactors?: string[], pages?: Array<[string,string]> }} opts
 */
export async function runLighthouse({
  baseUrl,
  outDir,
  runs = Number(process.env.LIGHTHOUSE_RUNS || 1),
  formFactors = (process.env.LIGHTHOUSE_FORM_FACTORS || "mobile").split(",").map((s) => s.trim()).filter(Boolean),
  pages = PAGES,
}) {
  fs.mkdirSync(outDir, { recursive: true });
  const chrome = await chromeLauncher.launch({
    chromePath: EDGE,
    chromeFlags: ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
  });

  const rows = [];
  let failed = 0;
  // Warm the Next.js server (route compilation + RSC/data caches) before the
  // first audit so page #1 is not penalised by a cold server start. Runs once
  // per form factor; Lighthouse still resets the browser cache per run.
  try {
    for (const formFactor of formFactors) {
      for (let pass = 0; pass < 2; pass++) {
        await Promise.all(pages.map(([, p]) => fetch(baseUrl + p).catch(() => {})));
      }
      for (const [name, p] of pages) {
        const url = baseUrl + p;
        try {
          const runResults = [];
          for (let run = 0; run < runs; run++) {
            const result = await lighthouse(url, {
              port: chrome.port,
              output: ["json", "html"],
              logLevel: "error",
              onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
              ...configFor(formFactor),
            });
            const extracted = extract(result.lhr);
            runResults.push(extracted);
            const reportJson = Array.isArray(result.report) ? result.report[0] : result.report;
            const reportHtml = Array.isArray(result.report) ? result.report[1] : null;
            const suffix = runs > 1 ? `-r${run + 1}` : "";
            fs.writeFileSync(path.join(outDir, `${name}-${formFactor}${suffix}.json`), reportJson);
            if (reportHtml && run === 0) {
              fs.writeFileSync(path.join(outDir, `${name}-${formFactor}.html`), reportHtml);
            }
          }
          const merged = medianOfRuns(runResults);
          const row = { page: p, name, formFactor, runCount: runs, ...merged };
          rows.push(row);
          console.log(
            `  ✓ [${formFactor}] ${p} perf=${merged.scores.performance} a11y=${merged.scores.accessibility} ` +
              `bp=${merged.scores["best-practices"]} seo=${merged.scores.seo} ` +
              `LCP=${merged.metrics.lcp_ms}ms CLS=${merged.metrics.cls} TBT=${merged.metrics.tbt_ms}ms (median of ${runs})`,
          );
        } catch (err) {
          failed++;
          rows.push({ page: p, name, formFactor, error: err.message });
          console.error(`  ✗ [${formFactor}] ${p} — ${err.message}`);
        }
      }
    }
  } finally {
    await chrome.kill();
  }

  const summary = {
    ranAt: new Date().toISOString(),
    runner: "lighthouse",
    browser: "Microsoft Edge (headless)",
    runsPerPage: runs,
    formFactors,
    fieldData: "FIELD_DATA_UNAVAILABLE",
    rows,
    failed,
  };
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(`\n[lighthouse] ${rows.length - failed}/${rows.length} page/profile combos audited`);
  return summary;
}