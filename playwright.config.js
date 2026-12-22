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
  webServer: {
    command: `node scripts/static-server.mjs "${siteRoot}" ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
