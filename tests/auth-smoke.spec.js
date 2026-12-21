// TBC-APP: opt-in authenticated smoke test.
// Runs only when TBC_TEST_EMAIL and TBC_TEST_PASSWORD are set; otherwise skipped.
// Signs in against the LIVE Firebase project the app uses, so use a dedicated
// test account (see /workspace/tbc-app-feat-tests/accounts.json on the QA box;
// credentials are never stored in this repo). It only reads; it does not write data.
const { test, expect } = require("@playwright/test");
const { watchPage } = require("./smoke-helpers");

const email = process.env.TBC_TEST_EMAIL;
const password = process.env.TBC_TEST_PASSWORD;

test.describe("TBC-APP authenticated smoke (opt-in)", () => {
  test.skip(!email || !password, "set TBC_TEST_EMAIL and TBC_TEST_PASSWORD to run");

  test("test account can sign in and reach the home screen or pending page", async ({ page, baseURL }) => {
    const w = watchPage(page, baseURL);
    await page.goto("/login.html");
    await page.fill("input#email", email);
    await page.fill("input#password", password);
    await page.locator("button", { hasText: /^Login$/ }).click();
    await page.waitForURL(/index\.html|pending\.html/, { timeout: 30_000 }).catch(async () => {
      const err = await page.locator("#error").textContent().catch(() => "");
      throw new Error(`login did not navigate away from login.html. Error shown: ${err || "(none)"}`);
    });
    const dest = new URL(page.url()).pathname;
    test.info().annotations.push({ type: "landed-on", description: dest });
    if (/pending\.html/.test(dest)) {
      await expect(page).toHaveTitle(/Pending/);
    } else {
      await expect(page.locator("h1.home-title")).toBeVisible();
      // An approved member should be able to open the directory without bouncing to login.
      await page.goto("/directory.html");
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      expect(new URL(page.url()).pathname, "approved user redirected away from directory").toMatch(/directory\.html$/);
    }
    const problems = [...w.pageErrors.map((e) => `uncaught exception: ${e}`)];
    expect(problems).toEqual([]);
  });
});
