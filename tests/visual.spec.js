// Visual-regression screenshot diffs for key public/unauthenticated TBC-APP pages.
// Update baselines intentionally with:
//   npx playwright test tests/visual.spec.js --update-snapshots
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

// Self-hosted Outfit (SIL OFL 1.1, see tests/fonts/OFL.txt) used only by the visual tests.
// The Google Fonts stylesheet request is answered with an @font-face that embeds this
// file, so the pages render in the real Outfit the site uses, identically on any machine
// and without network access to fonts.googleapis.com / fonts.gstatic.com.
const OUTFIT_TTF = fs.readFileSync(path.join(__dirname, "fonts", "Outfit[wght].ttf"));
const OUTFIT_CSS = `@font-face {
  font-family: 'Outfit';
  font-style: normal;
  font-weight: 100 900;
  font-display: block;
  src: url(data:font/ttf;base64,${OUTFIT_TTF.toString("base64")}) format('truetype-variations');
}
`;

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
        // sermons.html now loads streams from the Worker's /api/youtube proxy.
        await page.route("**/api/youtube/**", (route) =>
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
        await page.route(/^https:\/\/fonts\.googleapis\.com\//, (route) =>
          route.fulfill({ status: 200, contentType: "text/css; charset=utf-8", body: OUTFIT_CSS })
        );
        await page.route(/^https:\/\/fonts\.gstatic\.com\//, (route) => route.abort());

        const resp = await page.goto(p.path, { waitUntil: "networkidle" });
        // Make sure Outfit is loaded before the screenshot (it is served locally above).
        await page.evaluate(async () => {
          if (document.fonts) {
            await Promise.all([400, 500, 600, 700].map((w) => document.fonts.load(`${w} 16px Outfit`).catch(() => {})));
            await document.fonts.ready;
          }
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
