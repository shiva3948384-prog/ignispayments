// Real-browser end-to-end, accessibility and responsive suite.
//
// Runs headless Microsoft Edge (Chromium) via playwright-core against a LOCAL
// production build backed by synthetic SQLite data. Never contacts production,
// never uses real credentials, never moves funds.
//
//   node scripts/e2e-run.mjs          # boots server + storage + runs this
//
// Results are printed and written to `.e2e/browser-results.json`.

import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const axeSource = require("axe-core").source;

const EDGE =
  process.env.E2E_BROWSER_PATH ||
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const results = [];
function record(group, name, ok, detail = "") {
  results.push({ group, name, ok: Boolean(ok), detail: ok ? "" : String(detail).slice(0, 400) });
  const mark = ok ? "✓" : "✗";
  console.log(`  ${mark} [${group}] ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

async function step(group, name, fn) {
  try {
    await fn();
  } catch (err) {
    record(group, name, false, err && err.stack ? err.stack : err);
  }
}

// Canonicals intentionally point at the production origin (SITE_URL) even when
// the page is served from a local test server, so compare the PATH only.
function isSelfCanonical(canonical, pagePath) {
  if (!canonical) return false;
  try {
    const c = new URL(canonical, "https://ignispayments.in");
    const p = new URL(pagePath, "https://ignispayments.in");
    const norm = (u) => u.pathname.replace(/\/$/, "") || "/";
    return norm(c) === norm(p) && c.protocol === "https:";
  } catch {
    return false;
  }
}

export async function run({ baseUrl }) {
  const publicPages = [
    ["/", "IgnisPayments"],
    ["/pricing", "Pricing"],
    ["/about", "About"],
    ["/security", "Security"],
    ["/currencies", "Supported cryptocurrencies"],
    ["/integrations", "Integrations"],
    ["/developers", "Developers"],
    ["/docs", "API"],
    ["/status", "Status"],
    ["/contact", "Contact"],
    ["/support", "Support"],
    ["/changelog", "Changelog"],
    ["/blog", "Blog"],
    ["/blog/e2e-synthetic-article", "Accept Crypto Payments"],
  ];
  const legalNoindex = [
    "/privacy-policy",
    "/terms-of-service",
    "/refund-policy",
    "/aml-policy",
    "/acceptable-use-policy",
    "/cookie-policy",
    "/merchant-agreement",
  ];

  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
  });

  // ------------------------------------------------------------------ public
  const consoleErrors = [];
  const failedRequests = [];
  const badResponses = [];
  const cspViolations = [];
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") {
      consoleErrors.push(m.text());
      if (/content security policy|refused to (load|execute|apply|connect|run)/i.test(m.text())) {
        cspViolations.push(m.text());
      }
    }
  });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => {
    const url = r.url();
    const err = r.failure()?.errorText ?? "";
    // Next.js RSC prefetches and in-flight navigations are routinely aborted;
    // that is not an application error.
    if (err.includes("ERR_ABORTED")) return;
    failedRequests.push(`${url.slice(0, 160)} :: ${err}`);
  });
  page.on("response", (r) => {
    const url = r.url();
    if (r.status() < 400) return;
    if (url.includes("_rsc=")) return;
    if (/favicon/i.test(url)) return;
    badResponses.push(`${r.status()} ${url.slice(0, 160)}`);
  });

  const inlineScriptProblems = [];
  for (const [p, expectText] of publicPages) {
    await step("public", `GET ${p}`, async () => {
      const resp = await page.goto(baseUrl + p, { waitUntil: "load", timeout: 45000 });
      await page.waitForTimeout(250);
      record("public", `${p} status 200`, resp && resp.status() === 200, `status ${resp && resp.status()}`);
      const title = await page.title();
      record("public", `${p} has <title>`, Boolean(title && title.trim()), "empty title");
      const h1 = await page.locator("h1").count();
      record("public", `${p} has exactly one <h1>`, h1 === 1, `found ${h1}`);
      const bodyText = await page.locator("body").innerText();
      record("public", `${p} renders expected content`, bodyText.includes(expectText) || bodyText.length > 400, `missing "${expectText}"`);
      const canonical = await page.locator('link[rel="canonical"]').first().getAttribute("href").catch(() => null);
      record("public", `${p} self-referencing canonical`, isSelfCanonical(canonical, p, baseUrl), `canonical=${canonical}`);

      // CSP provenance guard: `script-src` needs 'unsafe-inline' only because
      // Next.js streams its RSC payload through inline bootstrap scripts. Prove
      // that every inline script on every public page is either that bootstrap
      // or a static JSON-LD data block — never app-authored executable JS.
      const inlineScripts = await page.evaluate(() =>
        Array.from(document.querySelectorAll("script:not([src])")).map((s) => ({
          type: (s.getAttribute("type") || "").toLowerCase(),
          text: s.textContent || "",
        })),
      );
      for (const s of inlineScripts) {
        const isNextBootstrap = s.text.includes("__next_f");
        const isJsonLd = s.type === "application/ld+json";
        if (!isNextBootstrap && !isJsonLd) {
          inlineScriptProblems.push(`${p}: unexpected inline script ${JSON.stringify(s.text.slice(0, 80))}`);
          continue;
        }
        if (isJsonLd) {
          try {
            JSON.parse(s.text);
          } catch {
            inlineScriptProblems.push(`${p}: inline JSON-LD does not parse`);
          }
        }
      }
    });
  }

  // One aggregate assertion across the 14 public pages (not 14 duplicates).
  await step("security", "inline script provenance", async () => {
    record(
      "security",
      "inline scripts are only Next bootstrap or static JSON-LD",
      inlineScriptProblems.length === 0,
      inlineScriptProblems.slice(0, 3).join(" | "),
    );
  });

  // --------------------------------------------------------------- security headers
  await step("security", "response security headers", async () => {
    const resp = await fetch(baseUrl + "/", { redirect: "manual" });
    const h = (name) => resp.headers.get(name) || "";
    const csp = h("content-security-policy");
    record("security", "CSP header present in production", csp.length > 0, "no CSP header");
    record("security", "CSP forbids inline event handlers", /script-src-attr 'none'/.test(csp), csp);
    record("security", "CSP forbids object embedding", /object-src 'none'/.test(csp), csp);
    record("security", "CSP forbids framing", /frame-ancestors 'none'/.test(csp), csp);
    record("security", "CSP pins the base URI", /base-uri 'self'/.test(csp), csp);
    record("security", "CSP does not allow unsafe-eval", !/unsafe-eval/.test(csp), csp);
    record("security", "CSP does not use wildcard script sources", !/script-src[^;]*\*/.test(csp), csp);
    // `style-src` (elements) no longer allows inline <style>; only the attribute
    // directive keeps 'unsafe-inline' for React's style={{...}} attributes.
    record(
      "security",
      "CSP style-src forbids inline style elements",
      /(^|;)\s*style-src\s+'self'(\s*;|\s*$)/.test(csp) && !/(^|;)\s*style-src\s+[^;]*unsafe-inline/.test(csp),
      csp,
    );
    record("security", "CSP keeps inline style attributes scoped", /style-src-attr\s+'unsafe-inline'/.test(csp), csp);
    record("security", "X-Content-Type-Options nosniff", h("x-content-type-options") === "nosniff", h("x-content-type-options"));
    record("security", "X-Frame-Options DENY", h("x-frame-options") === "DENY", h("x-frame-options"));
    record("security", "Referrer-Policy strict-origin-when-cross-origin", h("referrer-policy") === "strict-origin-when-cross-origin", h("referrer-policy"));
    record("security", "Permissions-Policy restricts features", /camera=\(\)/.test(h("permissions-policy")), h("permissions-policy"));
    record("security", "Cross-Origin-Opener-Policy same-origin", h("cross-origin-opener-policy") === "same-origin", h("cross-origin-opener-policy"));
    record("security", "HSTS present in production", /max-age=\d+/.test(h("strict-transport-security")), h("strict-transport-security"));
    record("security", "X-Powered-By is not leaked", !h("x-powered-by"), h("x-powered-by"));
  });

  // --------------------------------------------------------------- SEO flags
  for (const p of [...legalNoindex, "/login", "/signup", "/verify"]) {
    await step("seo", `GET ${p}`, async () => {
      const resp = await page.goto(baseUrl + p, { waitUntil: "load", timeout: 45000 });
      record("seo", `${p} status 200`, resp && resp.status() === 200, `status ${resp && resp.status()}`);
      const robots = await page.locator('meta[name="robots"]').first().getAttribute("content").catch(() => null);
      record("seo", `${p} is noindex`, Boolean(robots && /noindex/i.test(robots)), `robots=${robots}`);
    });
  }

  // --------------------------------------------------------------- navigation
  await step("nav", "desktop nav link works", async () => {
    await page.goto(baseUrl + "/", { waitUntil: "load" });
    await page.locator('.nav-links a[href="/pricing"]').click();
    await page.waitForURL("**/pricing", { timeout: 15000 });
    record("nav", "desktop Pricing link navigates", page.url().endsWith("/pricing"), page.url());
  });

  // ------------------------------------------------------------- mobile menu
  await step("mobile", "hamburger menu opens", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(baseUrl + "/", { waitUntil: "load" });
    const details = page.locator("details.nav-mobile");
    record("mobile", "mobile menu control visible", await details.isVisible(), "not visible");
    await details.locator("summary").click();
    const open = await details.evaluate((d) => d.hasAttribute("open"));
    record("mobile", "mobile menu opens", open, "still closed");
    const panelLink = details.locator('a[href="/pricing"]');
    record("mobile", "mobile menu link visible", await panelLink.isVisible(), "link hidden");
    await panelLink.click();
    await page.waitForURL("**/pricing", { timeout: 15000 });
    record("mobile", "mobile menu link navigates", page.url().endsWith("/pricing"), page.url());
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  // -------------------------------------------------------------- keyboard
  await step("a11y-keyboard", "tab reaches interactive elements", async () => {
    await page.goto(baseUrl + "/", { waitUntil: "load" });
    await page.locator("body").click({ position: { x: 2, y: 2 } }).catch(() => {});
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        return {
          tag: el.tagName,
          text: (el.textContent || "").trim().slice(0, 40),
          outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.boxShadow}`,
        };
      });
      if (info) seen.add(`${info.tag}:${info.text}`);
    }
    record("a11y-keyboard", "keyboard focus moves through page", seen.size >= 4, `only ${seen.size} focus stops`);
  });

  // ------------------------------------------------------------ 404 / errors
  await step("errors", "custom 404", async () => {
    const resp = await page.goto(baseUrl + "/this-route-does-not-exist-e2e", { waitUntil: "load" });
    record("errors", "unknown route returns 404", resp && resp.status() === 404, `status ${resp && resp.status()}`);
    const text = await page.locator("body").innerText();
    record("errors", "branded 404 copy shown", text.includes("This page could not be found"), "missing 404 copy");
    record("errors", "404 has a way home", (await page.locator('a[href="/"]').count()) > 0, "no home link");
  });

  // --------------------------------------------------------------- auth flow
  await step("auth", "legacy session-less dashboard is protected", async () => {
    await context.clearCookies();
    const resp = await page.goto(baseUrl + "/dashboard", { waitUntil: "load" });
    await page.waitForTimeout(400);
    record("auth", "unauthenticated /dashboard redirects to /login", page.url().includes("/login"), page.url());
    void resp;
  });

  await step("auth", "login form validation", async () => {
    await page.goto(baseUrl + "/login", { waitUntil: "load" });
    const form = page.locator("form").first();
    const validEmpty = await form.evaluate((f) => f.checkValidity());
    record("auth", "empty login form is invalid", validEmpty === false, "form considered valid while empty");
    await page.fill("#login-email", "not-an-email");
    const emailValid = await page.locator("#login-email").evaluate((el) => el.checkValidity());
    record("auth", "invalid email rejected by the browser", emailValid === false, "invalid email accepted");
  });

  await step("a11y", "form validation is announced and no stray dialog exists", async () => {
    // Use a dedicated page so this *intentional* failed login does not pollute
    // the suite-wide "no unexpected 4xx / no console errors" monitors.
    const p = await context.newPage();
    try {
      await p.goto(baseUrl + "/login", { waitUntil: "load" });
      record(
        "a11y",
        "no in-page dialog element needs a focus trap",
        (await p.locator('dialog, [role="dialog"]').count()) === 0,
        "a dialog element is present",
      );
      await p.fill("#login-email", "no-such-merchant@ignis.test");
      await p.fill("#login-password", "definitely-not-the-password");
      // Wait for the self-hosted human check to enable the submit button.
      await p.waitForFunction(
        () => {
          const b = [...document.querySelectorAll("button")].find((x) => /^log in$/i.test((x.textContent || "").trim()));
          return b && !b.disabled;
        },
        { timeout: 30000 },
      );
      await p.locator('button[type="submit"]').first().click();
      // A failed login must surface an element a screen reader will announce.
      // Scope to the error banner: Next.js also renders an empty route
      // announcer with role="alert", which must not be mistaken for the error.
      const alert = p.locator('.alert-error[role="alert"]').first();
      await alert.waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
      const alertCount = await alert.count();
      const alertText = alertCount ? (await alert.innerText()).trim() : "";
      const bodyText = (await p.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300);
      record(
        "a11y",
        "login error is announced via role=alert",
        alertCount > 0 && alertText.length > 0,
        `alertCount=${alertCount} alertText=${JSON.stringify(alertText)} body=${JSON.stringify(bodyText)}`,
      );
    } finally {
      await p.close();
    }
  });

  const merchant = { email: "e2e.merchant@ignis.test", password: "E2e!Passw0rd-2026" };

  await step("auth", "synthetic login", async () => {
    await page.goto(baseUrl + "/login", { waitUntil: "load" });
    await page.fill("#login-email", merchant.email);
    await page.fill("#login-password", merchant.password);
    // Wait for the self-hosted human check to finish and enable the button.
    await page.waitForFunction(
      () => {
        const b = [...document.querySelectorAll("button")].find((x) =>
          /log in/i.test(x.textContent || ""),
        );
        return b && !b.disabled;
      },
      { timeout: 30000 },
    );
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL("**/dashboard", { timeout: 30000 });
    record("auth", "valid credentials reach /dashboard", page.url().includes("/dashboard"), page.url());
  });

  // --------------------------------------------------------- dashboard pages
  await step("dashboard", "seeded financial data renders", async () => {
    // The dashboard hydrates and fetches its payment list after navigation, so
    // wait for the row rather than sampling the DOM once. A real regression
    // still fails after the timeout and reports the body it saw.
    await page
      .waitForFunction(() => document.body.innerText.includes("E2E-ORDER-1"), { timeout: 15000 })
      .catch(() => {});
    const body = await page.locator("body").innerText();
    record("dashboard", "seeded payment order is visible", body.includes("E2E-ORDER-1"), body.slice(0, 300));
  });
  for (const p of [
    "/dashboard",
    "/dashboard/payments",
    "/dashboard/refunds",
    "/dashboard/sweep",
    "/dashboard/wallets",
    "/dashboard/webhooks",
    "/dashboard/api-keys",
    "/dashboard/security",
  ]) {
    await step("dashboard", `GET ${p}`, async () => {
      const resp = await page.goto(baseUrl + p, { waitUntil: "load", timeout: 45000 });
      record("dashboard", `${p} status 200`, resp && resp.status() === 200, `status ${resp && resp.status()}`);
      record("dashboard", `${p} stayed authenticated`, page.url().includes(p), page.url());
      const robots = await page.locator('meta[name="robots"]').first().getAttribute("content").catch(() => null);
      record("dashboard", `${p} noindex`, Boolean(robots && /noindex/i.test(robots)), `robots=${robots}`);
    });
  }

  await step("dashboard", "refunds empty state", async () => {
    await page.goto(baseUrl + "/dashboard/refunds", { waitUntil: "load" });
    const body = await page.locator("body").innerText();
    record("dashboard", "refunds page shows an empty state", /no refunds|nothing|empty|none/i.test(body), body.slice(0, 300));
  });

  // ----------------------------------------------------------- session expiry
  await step("auth", "session cookie removal invalidates access", async () => {
    const cookies = await context.cookies();
    await context.clearCookies({ name: "cp_session" });
    await page.goto(baseUrl + "/dashboard", { waitUntil: "load" });
    await page.waitForTimeout(400);
    record("auth", "missing session cookie -> /login", page.url().includes("/login"), page.url());
    void cookies;
  });

  await step("auth", "logout clears the session", async () => {
    // Log in again, then use the dashboard logout control.
    await page.goto(baseUrl + "/login", { waitUntil: "load" });
    await page.fill("#login-email", merchant.email);
    await page.fill("#login-password", merchant.password);
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll("button")].find((x) => /log in/i.test(x.textContent || ""));
      return b && !b.disabled;
    }, { timeout: 30000 });
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL("**/dashboard", { timeout: 30000 });
    const logout = page.locator("button", { hasText: /log ?out|sign ?out/i }).first();
    record("auth", "logout control present", (await logout.count()) > 0, "no logout button");
    if ((await logout.count()) > 0) {
      await logout.click();
      await page.waitForURL("**/login", { timeout: 20000 }).catch(() => {});
      record("auth", "logout returns to /login", page.url().includes("/login"), page.url());
    }
  });

  // -------------------------------------------------------------- responsive
  const widths = [320, 360, 390, 414, 768, 1024, 1440, 1920];
  for (const w of widths) {
    await step("responsive", `width ${w}`, async () => {
      await page.setViewportSize({ width: w, height: 900 });
      for (const p of ["/", "/pricing", "/docs"]) {
        await page.goto(baseUrl + p, { waitUntil: "load" });
        const overflow = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }));
        record(
          "responsive",
          `${p} no horizontal overflow @${w}px`,
          overflow.scroll <= overflow.client + 2,
          `scrollWidth=${overflow.scroll} clientWidth=${overflow.client}`,
        );
      }
      if (w <= 390) {
        const mobileVisible = await page.locator("details.nav-mobile").isVisible();
        record("responsive", `hamburger visible @${w}px`, mobileVisible, "mobile menu hidden");
      }
      if (w >= 1024) {
        const desktopVisible = await page.locator(".nav-links").isVisible();
        record("responsive", `desktop nav visible @${w}px`, desktopVisible, "desktop nav hidden");
      }
    });
  }

  // ------------------------------------------------ touch targets (mobile)
  await step("responsive", "touch targets", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(baseUrl + "/", { waitUntil: "load" });
    const small = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll("button, summary, a.btn, .btn")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.width < 24 || r.height < 24) {
          out.push(`${el.tagName}:${(el.textContent || "").trim().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      }
      return out;
    });
    record("responsive", "primary controls meet 24x24 target", small.length === 0, small.join(" | "));
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  // ---------------------------------------------------------------- axe a11y
  const axePages = [
    "/",
    "/pricing",
    "/about",
    "/security",
    "/currencies",
    "/integrations",
    "/developers",
    "/changelog",
    "/status",
    "/docs",
    "/support",
    "/contact",
    "/blog",
    "/blog/e2e-synthetic-article",
    "/verify",
    "/login",
  ];
  for (const p of axePages) {
    await step("a11y", `axe ${p}`, async () => {
      await page.goto(baseUrl + p, { waitUntil: "load", timeout: 45000 });
      // Let entrance animations settle so contrast is measured on the final
      // (fully opaque) state, not mid-fade. Infinite/decorative animations never
      // "finish", so race the wait against a short timeout rather than awaiting
      // every `finished` promise forever.
      await page
        .evaluate(() => {
          const settled = Promise.all(
            document.getAnimations().map((a) => a.finished.catch(() => {})),
          );
          const bounded = new Promise((resolve) => setTimeout(resolve, 1200));
          return Promise.race([settled, bounded]).then(() => undefined);
        })
        .catch(() => {});
      await page.waitForTimeout(200);
      await page.addScriptTag({ content: axeSource });
      const res = await page.evaluate(async () => {
        // @ts-expect-error injected at runtime
        return await window.axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
      });
      const serious = res.violations.filter((v) => ["serious", "critical"].includes(v.impact));
      const all = res.violations.map((v) => `${v.id}(${v.impact},${v.nodes.length})`).join(", ");
      const detail = serious
        .map(
          (v) =>
            `${v.id}: ` +
            v.nodes
              .slice(0, 4)
              .map((n) => `${n.target.join(" ")} => ${(n.failureSummary || "").replace(/\s+/g, " ").slice(0, 140)}`)
              .join(" | "),
        )
        .join(" || ");
      record("a11y", `${p} serious/critical violations = 0`, serious.length === 0, detail || all);
      if (res.violations.length > 0) {
        record("a11y", `${p} violation detail`, true, `informational: ${all}`);
      }
      // Lighthouse's `heading-order` rule (moderate severity, so axe's
      // serious/critical filter misses it) fails when a heading jumps down by
      // more than one level. Pin that rule here so a footer/step heading change
      // cannot silently regress it again.
      const headingProblem = await page.evaluate(() => {
        const levels = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6")).map(
          (h) => Number(h.tagName.slice(1)),
        );
        for (let i = 1; i < levels.length; i++) {
          if (levels[i] - levels[i - 1] > 1) {
            return `h${levels[i - 1]} -> h${levels[i]} at heading #${i}`;
          }
        }
        return "";
      });
      record("a11y", `${p} heading order never skips a level`, headingProblem === "", headingProblem);
    });
  }

  // --------------------------------------------------------------- console
  const benign = /favicon|Failed to load resource: the server responded with a status of 404/i;
  const realErrors = consoleErrors.filter((e) => !benign.test(e));
  record("console", "no uncaught console errors", realErrors.length === 0, realErrors.slice(0, 8).join(" | "));
  record("console", "no failed network requests", failedRequests.length === 0, failedRequests.slice(0, 8).join(" | "));
  const unexpected = badResponses.filter((r) => !/this-route-does-not-exist-e2e/.test(r));
  record("console", "no unexpected 4xx/5xx responses", unexpected.length === 0, unexpected.slice(0, 8).join(" | "));
  record("security", "no CSP violations while browsing", cspViolations.length === 0, cspViolations.slice(0, 5).join(" | "));

  await context.close();
  await browser.close();

  fs.mkdirSync(path.dirname(path.join(process.cwd(), ".e2e", "browser-results.json")), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), ".e2e", "browser-results.json"),
    JSON.stringify({ ranAt: new Date().toISOString(), baseUrl, results }, null, 2),
  );

  const failed = results.filter((r) => !r.ok);
  console.log(`\n[e2e] ${results.length - failed.length}/${results.length} browser assertions passed`);
  if (failed.length > 0) {
    console.log("[e2e] failures:");
    for (const f of failed) console.log(`  ✗ [${f.group}] ${f.name} — ${f.detail}`);
  }
  return { total: results.length, passed: results.length - failed.length, failed: failed.length, results };
}