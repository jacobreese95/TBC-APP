// Public events page (events.html) with the occurrence feed (feat/public-feed-occurrences).
// /api/public-events is stubbed, so no Worker or Firebase is needed. Checked at 390px and 1280px.
const { test, expect } = require("@playwright/test");

function key(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function plus(days) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + days); return key(d); }

const D1 = plus(3), D2 = plus(10), D3 = plus(17), MOVED = plus(12);
// Default feed shape: one entry per occurrence, no recurrence/exceptions.
const OCCURRENCES = {
  ok: true, configured: true, view: "occurrences", from: plus(0), to: plus(90), days: 90,
  events: [
    { id: "oneoff", title: "Christmas Fellowship", date: D1, time: "18:00", allDay: false, ministry: "Whole Church", description: "", public: true },
    { id: "wk@" + D2, seriesId: "wk", occurrenceDate: D2, isRecurring: true, title: "Weekly Prayer", date: D2, time: null, allDay: true, ministry: "Whole Church", description: "", public: true },
    { id: "wk@" + D3, seriesId: "wk", occurrenceDate: D3, isRecurring: true, isException: true, title: "Weekly Prayer (moved)", date: D3, time: "19:30", allDay: false, ministry: "Whole Church", description: "", public: true },
    { id: "legacyNoFlag", title: "Legacy not public", date: D1, time: null, ministry: "Whole Church", description: "" },
  ],
};
// Old series shape (?view=series or a stale cached response): events.html still expands it.
const SERIES = {
  ok: true, configured: true, view: "series",
  events: [
    { id: "wk", title: "Weekly Prayer", date: D2, time: null, allDay: true, ministry: "Whole Church", description: "", public: true,
      recurrence: { freq: "weekly", interval: 1, count: 3 }, exceptions: {} },
  ],
};

async function stub(page, body) {
  await page.route("**/api/public-events*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }));
}

for (const vp of [{ name: "mobile 390", width: 390, height: 844 }, { name: "desktop 1280", width: 1280, height: 900 }]) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("occurrence feed renders each occurrence once, with no double expansion", async ({ page }) => {
      await stub(page, OCCURRENCES);
      await page.goto("/events.html");
      const cards = page.locator("#pub-list .pub-event");
      await expect(cards).toHaveCount(3);
      await expect(page.locator("#pub-list")).toContainText("Weekly Prayer");
      await expect(page.locator("#pub-list")).not.toContainText("Legacy not public");
      const titles = await cards.locator("h3").allTextContents();
      expect(titles.filter((t) => t === "Weekly Prayer").length).toBe(1);
      // Sorted by date: the one-off first.
      expect(titles[0]).toBe("Christmas Fellowship");
      // Series occurrences keep the "repeats" label.
      await expect(cards.nth(1)).toContainText("repeats");
      // Ministry filter still works: picking only Nursery hides the Whole Church events.
      await page.locator("#pub-filters button", { hasText: "Whole Church" }).click();
      await expect(page.locator("#pub-list")).toContainText("No public events match");
      await page.locator("#pub-list .list-state-action").click();
      await expect(page.locator("#pub-list .pub-event")).toHaveCount(3);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });

    test("series-shaped response is still expanded client-side", async ({ page }) => {
      await stub(page, SERIES);
      await page.goto("/events.html");
      await expect(page.locator("#pub-list .pub-event")).toHaveCount(3);
      await expect(page.locator("#pub-list .pub-day")).toHaveCount(3);
    });

    test("empty occurrence feed shows the service-times empty state", async ({ page }) => {
      await stub(page, { ok: true, configured: true, view: "occurrences", events: [] });
      await page.goto("/events.html");
      await expect(page.locator("#pub-list")).toContainText("No public events are listed");
      await expect(page.locator("#pub-list")).toContainText("Wednesday Evening");
    });
  });
}
