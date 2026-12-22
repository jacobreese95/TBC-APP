// Generic smoke checks shared by every TBC repo:
//   - every HTML page is served with HTTP 200 and is actually an HTML document
//   - no uncaught JS exceptions, no console errors
//   - no failed local requests (404s on local files, etc.)
// External (third-party) request failures are reported as annotations only.
// Local net::ERR_ABORTED requests are dropped by watchPage() ONLY when the main
// frame actually navigated to a different page (navigatedAway, compared with
// pageKey); aborts without such a navigation and genuine 4xx/5xx always fail.
const { test, expect } = require("@playwright/test");
const { listPages, watchPage, siteRoot, stubYoutubeProxy } = require("./smoke-helpers");
const fs = require("node:fs");
const path = require("node:path");

const pages = listPages();


test.describe("every page loads cleanly", () => {
  for (const p of pages) {
    test(`/${p}`, async ({ page, baseURL }, testInfo) => {
      if (p === "sermons.html") {
        // sermons.html loads streams through the Worker's /api/youtube proxy. Stub the proxy with a
        // 200 fixture so this page is checked without calling the live YouTube API.
        await stubYoutubeProxy(page, "ok");
      }
      const src = fs.readFileSync(path.join(siteRoot, p), "utf8");
      const w = watchPage(page, baseURL);

      // Redirect-abort handling: a page whose <head> immediately does
      // location.replace() (placeholder ministry pages) can abort the document
      // request itself, so page.goto rejects with ERR_ABORTED / "interrupted by
      // another navigation". Accept that only if the browser ended up on a
      // different URL; otherwise rethrow.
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

      const finalUrl = new URL(page.url());
      const finalPath = finalUrl.pathname;
      if (w.navigatedAway()) {
        testInfo.annotations.push({ type: "redirect", description: `/${p} -> ${finalPath}${finalUrl.search}` });
      }
      if (w.failedExternal.length) {
        testInfo.annotations.push({ type: "external-request-failed", description: [...new Set(w.failedExternal)].join(" | ") });
      }

      // Single abort filter: w.failedLocal already excludes local net::ERR_ABORTED
      // only when the main frame navigated to a different page.
      const problems = [
        ...w.pageErrors.map((e) => `uncaught exception: ${e}`),
        ...w.consoleErrors.map((e) => `console.error: ${e}`),
        ...[...new Set(w.failedLocal)].map((e) => `failed local request: ${e}`),
      ];
      expect(problems, `problems on /${p}\n  ${problems.join("\n  ")}`).toEqual([]);
    });
  }
});
