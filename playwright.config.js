// Playwright smoke & visual-regression test configuration (Chromium only).
const { defineConfig } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const qa = require("./qa.config.json");

// Never reuse a server that is already listening: on a shared machine it may be
// serving a different checkout, so the tests would silently run against the wrong
// files. Always start this checkout's own server, on QA_PORT if set, otherwise on
// a free port picked now. The chosen port is written back to QA_PORT so every
// process that loads this config (workers, UI mode) uses the same port.
function pickFreePort() {
  const out = execFileSync(process.execPath, ["-e",
    "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close();});",
  ], { encoding: "utf8" });
  return Number(out.trim());
}
const port = Number(process.env.QA_PORT) || pickFreePort();
process.env.QA_PORT = String(port);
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
    reuseExistingServer: false,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
