// TBC-APP: login screen and navigation checks (no live sign-in).
const { test, expect } = require("@playwright/test");
require("./smoke-pages");

test.describe("TBC-APP login screen", () => {
  test("login.html renders the email/password form", async ({ page }) => {
    const resp = await page.goto("/login.html");
    expect(resp.status()).toBe(200);
    await expect(page).toHaveTitle(/Login - TBC Church App/);
    await expect(page.locator("h2", { hasText: "Login" })).toBeVisible();
    await expect(page.locator("input#email")).toBeVisible();
    await expect(page.locator("input#password")).toBeVisible();
    await expect(page.locator("input#password")).toHaveAttribute("type", "password");
    await expect(page.locator("button", { hasText: /^Login$/ })).toBeVisible();
    await expect(page.locator('a[href="signup.html"]')).toBeVisible();
    // Firebase SDK loaded from the CDN and auth.js initialised it.
    await expect.poll(() => page.evaluate(() => typeof window.signInUser)).toBe("function");
  });

  test("signup.html renders the create-account form", async ({ page }) => {
    await page.goto("/signup.html");
    await expect(page).toHaveTitle(/Create Account/);
    await expect(page.locator("input[type=password]").first()).toBeVisible();
    await expect(page.locator("input[type=email], input#email").first()).toBeVisible();
  });

  for (const p of ["calendar.html", "chat.html", "directory.html", "profile.html", "admin.html", "music-groups.html", "soul-winning.html", "upload-photos.html"]) {
    test(`signed-out visit to /${p} lands on the login screen`, async ({ page }) => {
      await page.goto("/" + p);
      await page.waitForURL(/login\.html/, { timeout: 15_000 });
      await expect(page.locator("input#email")).toBeVisible();
      await expect(page.locator("input#password")).toBeVisible();
    });
  }
});

test.describe("TBC-APP public pages and navigation", () => {
  test("home page shows title, tiles and the menu drawer", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page).toHaveTitle(/TBC Church App/);
    await expect(page.locator("h1.home-title")).toBeVisible();
    expect(await page.locator(".home-tile").count()).toBeGreaterThan(3);
    await page.locator("button.hamburger").click();
    await expect(page.locator("#navDrawer")).toHaveClass(/open/);
    await expect(page.locator('#navDrawer a[href="about.html"]')).toBeVisible();
  });

  test("menu drawer link opens About Us", async ({ page }) => {
    await page.goto("/index.html");
    await page.locator("button.hamburger").click();
    await page.locator('#navDrawer a[href="about.html"]').click();
    await page.waitForURL(/about\.html/);
    await expect(page).toHaveTitle(/About Us/);
  });

  test("Bible index links to Old and New Testament", async ({ page }) => {
    await page.goto("/bible/index.html");
    await expect(page.locator("h1")).toContainText(/Bible/);
    await expect(page.getByText("Old Testament").first()).toBeVisible();
    await expect(page.getByText("New Testament").first()).toBeVisible();
  });
});
