// Real Lighthouse lab audits against the LOCAL production build.
//
// Runs headless Microsoft Edge via chrome-launcher, one audit per page, and
// saves the JSON + HTML reports under `.e2e/lighthouse/`. These are *laboratory*
// measurements only — no field/CrUX data is available offline, so INP and
// real-user CWV are explicitly NOT claimed.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// Lighthouse 13 is published as an ES module; `require()` returns the module
// namespace, so the callable lives on `.default`.
const lighthouseModule = require("lighthouse");
const lighthouse = lighthouseModule.default ?? lighthouseModule;
const chromeLauncher = require("chrome-launcher");

const EDGE =
  process.env.E2E_BROWSER_PATH ||
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const PAGES = [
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

export async function runLighthouse({ baseUrl, outDir }) {
  fs.mkdirSync(outDir, { recursive: true });
  const chrome = await chromeLauncher.launch({
    chromePath: EDGE,
    chromeFlags: ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
  });

  const rows = [];
  let failed = 0;
  // Warm the Next.js server (route compilation + RSC/data caches) before the
  // first audit so page #1 is not penalised by a cold server start. This warms
  // only the server; Lighthouse still resets the browser cache per run.
  for (let pass = 0; pass < 2; pass++) {
    await Promise.all(PAGES.map(([, p]) => fetch(baseUrl + p).catch(() => {})));
  }
  try {
    for (const [name, p] of PAGES) {
      const url = baseUrl + p;
      try {
        const result = await lighthouse(url, {
          port: chrome.port,
          output: ["json", "html"],
          logLevel: "error",
          onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
          formFactor: "mobile",
          screenEmulation: {
            mobile: true,
            width: 390,
            height: 844,
            deviceScaleFactor: 3,
            disabled: false,
          },
          throttlingMethod: "simulate",
        });
        const lhr = result.lhr;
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
        const reportJson = Array.isArray(result.report) ? result.report[0] : result.report;
        const reportHtml = Array.isArray(result.report) ? result.report[1] : null;
        fs.writeFileSync(path.join(outDir, `${name}.json`), reportJson);
        if (reportHtml) fs.writeFileSync(path.join(outDir, `${name}.html`), reportHtml);

        const row = { page: p, name, scores, metrics };
        rows.push(row);
        console.log(
          `  ✓ ${p} perf=${scores.performance} a11y=${scores.accessibility} ` +
            `bp=${scores["best-practices"]} seo=${scores.seo} LCP=${metrics.lcp_ms}ms CLS=${metrics.cls} TBT=${metrics.tbt_ms}ms`,
        );
      } catch (err) {
        failed++;
        rows.push({ page: p, name, error: err.message });
        console.error(`  ✗ ${p} — ${err.message}`);
      }
    }
  } finally {
    await chrome.kill();
  }

  const summary = { ranAt: new Date().toISOString(), runner: "lighthouse", browser: "Microsoft Edge (headless)", rows, failed };
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(`\n[lighthouse] ${rows.length - failed}/${rows.length} pages audited`);
  return summary;
}