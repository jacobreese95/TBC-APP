// Generic smoke checks shared by every TBC repo:
//   - every HTML page is served with HTTP 200 and is actually an HTML document
//   - no uncaught JS exceptions, no console errors
//   - no failed local requests (404s on local files, etc.)
// External (third-party) request failures are reported as annotations only.
const { test, expect } = require("@playwright/test");
const { listPages, watchPage, siteRoot } = require("./smoke-helpers");
const fs = require("node:fs");
const path = require("node:path");

const pages = listPages();

test.describe("every page loads cleanly", () => {
  for (const p of pages) {
    test(`/${p}`, async ({ page, baseURL }, testInfo) => {
      if (p === "sermons.html") {
        // sermons.html calls the YouTube Data API v3 with the key embedded in the page.
        // That API is not enabled in the Google Cloud project that owns the key, so YouTube
        // answers 403 "Permission denied on the service." and the page logs a console error.
        // Expected to fail until Jacob enables "YouTube Data API v3" (Google Cloud Console ->
        // APIs & Services -> Library) for that key's project and allows it on the key.
        // test.fail() keeps this green while it fails and turns it red once it starts passing,
        // so this marker gets noticed and removed. Only this page's test is affected.
        test.fail(true, "sermons.html: YouTube Data API v3 not enabled for the API key's Google Cloud project");
      }
      const src = fs.readFileSync(path.join(siteRoot, p), "utf8");
      const w = watchPage(page, baseURL);
      const resp = await page.goto("/" + p, { waitUntil: "load" });
      expect(resp, "no response").toBeTruthy();
      expect(resp.status(), `HTTP status for /${p}`).toBe(200);

      // Placeholder or truncated files served as .html (e.g. "FULL_CALENDAR_CONTENT").
      expect(/<html[\s>]/i.test(src), `${p} is not an HTML document (starts with: ${JSON.stringify(src.slice(0, 40))})`).toBe(true);

      // Let deferred scripts, redirects and async fetches settle.
      await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
      await page.waitForTimeout(1000);

      const finalPath = new URL(page.url()).pathname;
      if (finalPath !== "/" + p && !(p === "index.html" && finalPath === "/")) {
        testInfo.annotations.push({ type: "redirect", description: `/${p} -> ${finalPath}` });
      }
      if (w.failedExternal.length) {
        testInfo.annotations.push({ type: "external-request-failed", description: [...new Set(w.failedExternal)].join(" | ") });
      }

      const problems = [
        ...w.pageErrors.map((e) => `uncaught exception: ${e}`),
        ...w.consoleErrors.map((e) => `console.error: ${e}`),
        ...[...new Set(w.failedLocal)].map((e) => `failed local request: ${e}`),
      ];
      expect(problems, `problems on /${p}\n  ${problems.join("\n  ")}`).toEqual([]);
    });
  }
});
