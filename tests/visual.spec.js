// Visual-regression screenshot diffs for key public/unauthenticated TBC-APP pages.
// Update baselines intentionally with:
//   npx playwright test tests/visual.spec.js --update-snapshots
const { test, expect } = require("@playwright/test");

const FIXED_TIME = new Date("2026-06-15T12:00:00Z");

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
];

const PUBLIC_EVENTS_FIXTURE = {
  configured: true,
  events: [
    {
      id: "vis-1",
      title: "Sunday Morning Worship",
      date: "2026-06-21",
      time: "10:30",
      ministry: "Whole Church",
      description: "Weekly church worship service.",
      public: true,
    },
    {
      id: "vis-2",
      title: "Youth Fellowship Night",
      date: "2026-06-26",
      time: "18:30",
      ministry: "Youth Program",
      description: "Games, Bible study, and refreshments.",
      public: true,
    },
  ],
};

const PAGES = [
  { name: "home", path: "/index.html", maskVideo: true },
  { name: "login", path: "/login.html" },
  { name: "about", path: "/about.html" },
  { name: "events", path: "/events.html" },
  { name: "sermons", path: "/sermons.html" },
  { name: "bible", path: "/bible/index.html" },
];

test.describe("TBC-APP visual regression", () => {
  for (const p of PAGES) {
    for (const vp of VIEWPORTS) {
      test(`${p.name} (${vp.name} ${vp.width}x${vp.height})`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({
          baseURL,
          viewport: { width: vp.width, height: vp.height },
          reducedMotion: "reduce",
          locale: "en-US",
          timezoneId: "America/Chicago",
          serviceWorkers: "block",
        });
        const page = await context.newPage();
        await page.clock.install({ time: FIXED_TIME });

        // Deterministic network stubs: public events API, YouTube Data API, Firebase backends.
        await page.route("**/api/public-events*", (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(PUBLIC_EVENTS_FIXTURE),
          })
        );
        await page.route(/^https:\/\/www\.googleapis\.com\/youtube\/v3\//, (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ items: [] }),
          })
        );
        await page.route(
          /^https:\/\/(firestore|identitytoolkit|securetoken|firebaseinstallations|fcm)\.googleapis\.com\//,
          (route) => route.abort()
        );
        await page.route(/^https:\/\/(www\.youtube\.com|i\.ytimg\.com)\//, (route) => route.abort());

        const resp = await page.goto(p.path, { waitUntil: "networkidle" });
        // Pin system sans-serif to Liberation Sans (installed by Playwright --with-deps on Ubuntu/Debian)
        // so local Linux boxes and GitHub Actions ubuntu-latest render identical font metrics.
        await page.addStyleTag({
          content: 'body, button, input, select, textarea { font-family: "Liberation Sans", "DejaVu Sans", sans-serif !important; }',
        });
        expect(resp && resp.status()).toBe(200);

        await page.evaluate(async () => {
          for (const img of Array.from(document.querySelectorAll("img"))) {
            if (img.loading === "lazy") img.loading = "eager";
          }
          await Promise.all(
            Array.from(document.querySelectorAll("img")).map((img) =>
              img.complete
                ? Promise.resolve()
                : new Promise((resolve) => {
                    img.addEventListener("load", resolve, { once: true });
                    img.addEventListener("error", resolve, { once: true });
                  })
            )
          );
          for (const v of Array.from(document.querySelectorAll("video"))) {
            try { v.pause(); } catch {}
          }
          if (document.fonts && document.fonts.ready) await document.fonts.ready;
        });
        await page.waitForTimeout(300);

        const mask = p.maskVideo ? [page.locator("video")] : [];
        await expect(page).toHaveScreenshot(`${p.name}-${vp.name}.png`, {
          fullPage: true,
          animations: "disabled",
          maxDiffPixelRatio: 0.01,
          mask,
        });

        await context.close();
      });
    }
  }
});
