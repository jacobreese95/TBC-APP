// Playwright smoke & visual-regression test configuration (Chromium only).
const { defineConfig } = require("@playwright/test");
const qa = require("./qa.config.json");

const port = Number(process.env.QA_PORT || qa.port || 4173);
const siteRoot = qa.siteRoot || ".";

module.exports = defineConfig({
  testDir: "./tests",
  // Only Playwright specs; the Firestore rules suite (tests/rules/*.suite.mjs) runs under node --test via scripts/test-rules.mjs.
  testMatch: /.*\.spec\.js$/,
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFileName}/{arg}{ext}",
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: "disabled",
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: "chromium",
    serviceWorkers: "block",
  },
  // Serve the site through the real Cloudflare Worker (wrangler dev, local mode) so the
  // Worker's /api/* routes (e.g. /api/public-events) respond exactly as in production.
  // No secrets are provided: /api/public-events then returns its normal degraded
  // { ok: true, configured: false, events: [] } response. Needs Wrangler 4 (the
  // run_worker_first array in wrangler.jsonc is not supported by Wrangler 3).
  // scripts/static-server.mjs is kept for manual use but does not run the Worker.
  // scripts/wrangler.qa.jsonc + scripts/qa-worker.mjs wrap the real worker.js and only keep
  // .html URLs from being redirected to extensionless paths (see those files).
  webServer: {
    command: `wrangler dev --local --ip 127.0.0.1 --port ${port} --config scripts/wrangler.qa.jsonc`,
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
