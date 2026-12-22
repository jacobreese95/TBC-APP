// Generic smoke checks shared by every TBC repo:
//   - every HTML page is served with HTTP 200 and is actually an HTML document
//   - no uncaught JS exceptions, no console errors
//   - no failed local requests (404s on local files, etc.)
// External (third-party) request failures are reported as annotations only.
// Local net::ERR_ABORTED requests are treated as benign ONLY when a top-level
// navigation/redirect occurred (e.g. placeholder redirect or auth.js redirecting
// signed-out visitors to login.html mid-load); genuine 4xx/5xx responses always fail.
const { test, expect } = require("@playwright/test");
const { listPages, watchPage, siteRoot } = require("./smoke-helpers");
const fs = require("node:fs");
const path = require("node:path");

const pages = listPages();

test.describe("every page loads cleanly", () => {
  for (const p of pages) {
    test(`/${p}`, async ({ page, baseURL }, testInfo) => {
      const src = fs.readFileSync(path.join(siteRoot, p), "utf8");
      const w = watchPage(page, baseURL);

      let resp = null;
      try {
        resp = await page.goto("/" + p, { waitUntil: "load" });
      } catch (err) {
        if (!/ERR_ABORTED|interrupted by another navigation/i.test(String(err?.message || err))) {
          throw err;
        }
      }
      if (resp) {
        expect(resp.status(), `HTTP status for /${p}`).toBe(200);
      } else {
        await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => {});
        expect(new URL(page.url()).pathname, `/${p} aborted without redirecting`).not.toBe("/" + p);
      }

      // Placeholder or truncated files served as .html (e.g. "FULL_CALENDAR_CONTENT").
      expect(/<html[\s>]/i.test(src), `${p} is not an HTML document (starts with: ${JSON.stringify(src.slice(0, 40))})`).toBe(true);

      // Let deferred scripts, redirects and async fetches settle.
      await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
      await page.waitForTimeout(1000);

      const finalPath = new URL(page.url()).pathname;
      const redirected =
        (finalPath !== "/" + p && !(p === "index.html" && finalPath === "/")) ||
        w.navigations.length > 1;
      if (redirected) {
        testInfo.annotations.push({ type: "redirect", description: `/${p} -> ${finalPath}` });
        if (w.abortedLocal.length) {
          testInfo.annotations.push({
            type: "aborted-by-redirect",
            description: [...new Set(w.abortedLocal)].join(" | "),
          });
        }
      }
      if (w.failedExternal.length) {
        testInfo.annotations.push({ type: "external-request-failed", description: [...new Set(w.failedExternal)].join(" | ") });
      }

      const localFailures = redirected ? w.failedLocal : [...w.failedLocal, ...w.abortedLocal];
      const problems = [
        ...w.pageErrors.map((e) => `uncaught exception: ${e}`),
        ...w.consoleErrors.map((e) => `console.error: ${e}`),
        ...[...new Set(localFailures)].map((e) => `failed local request: ${e}`),
      ];
      expect(problems, `problems on /${p}\n  ${problems.join("\n  ")}`).toEqual([]);
    });
  }
});
