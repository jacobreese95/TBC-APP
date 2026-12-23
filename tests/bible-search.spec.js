// Playwright tests for Bible reference + full-text search (feat/bible-search).
// KJV chapter text is stubbed from the committed search index, and Firebase is blocked,
// so nothing external or live is touched.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const core = require("../TBC-APP/bible/search/bible-search-core.js");
const gz = fs.readFileSync(path.join(__dirname, "../TBC-APP/bible/search/kjv-search.bin.gz"));
const raw = zlib.gunzipSync(gz);
const idx = core.decodeIndex(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));

function bookJson(file) {
  const bi = idx.books.findIndex((b) => b.file === file);
  const b = idx.books[bi];
  const chapters = [];
  let id = b.start;
  b.verses.forEach((cnt, ci) => {
    const verses = [];
    for (let v = 1; v <= cnt; v++) verses.push({ verse: String(v), text: idx.texts[id++] });
    chapters.push({ chapter: String(ci + 1), verses });
  });
  return JSON.stringify({ book: b.name, chapters });
}

async function stubNetwork(context) {
  await context.route(/^https:\/\/cdn\.jsdelivr\.net\/gh\/aruljohn\/Bible-kjv@master\/(.+)\.json$/, (route) => {
    const file = decodeURIComponent(route.request().url().split("/").pop().replace(/\.json$/, ""));
    if (!idx.books.some((b) => b.file === file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: "application/json", body: bookJson(file) });
  });
  await context.route(/^https:\/\/(firestore|identitytoolkit|securetoken|firebaseinstallations|fcm)\.googleapis\.com\//, (r) => r.abort());
  await context.route(/^https:\/\/bolls\.life\//, (r) => r.abort());
}

async function search(page, text) {
  const input = page.locator("#refSearch");
  await input.fill(text);
  await expect(page.locator("#searchResults li.search-result").first()).toBeVisible();
}

test.describe("Bible search", () => {
  test.beforeEach(async ({ context }) => {
    await stubNetwork(context);
  });

  test("typing words shows ranked, highlighted results and tapping one opens the verse", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "Jesus wept");
    const first = page.locator("#searchResults li.search-result").first();
    await expect(first.locator(".search-ref")).toHaveText("John 11:35");
    await expect(first.locator("mark")).toHaveText(["Jesus", "wept"]);
    await expect(page.locator("#searchStatus")).toContainText(/verses? found/);
    await first.locator("a").click();
    await page.waitForURL(/reader\.html\?book=John&chapter=11&verse=35/);
    const verse = page.locator("#v-35");
    await expect(verse).toHaveClass(/highlight/);
    await expect(verse).toContainText("Jesus wept.");
  });

  test("a reference is offered as the top result and opens that verse", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "jn 3 16");
    const first = page.locator("#searchResults li.search-result").first();
    await expect(first).toHaveClass(/search-jump/);
    await expect(first.locator(".search-ref")).toHaveText("Go to John 3:16");
    await page.locator("#refSearch").press("Enter");
    await page.waitForURL(/reader\.html\?book=John&chapter=3&verse=16/);
    await expect(page.locator("#v-16")).toHaveClass(/highlight/);
  });

  test("'1 cor 13' jumps to 1 Corinthians 13", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "1 cor 13");
    await page.locator("#searchResults li.search-jump a").click();
    await page.waitForURL(/reader\.html\?book=1%20Corinthians&chapter=13/);
    await expect(page.locator("#v-1")).toBeVisible();
  });

  test("half-remembered modern wording finds the KJV verse", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "the lord is my shepherd i will not want");
    await expect(page.locator("#searchResults li.search-result").first().locator(".search-ref")).toHaveText("Psalms 23:1");
  });

  test("filters limit results to a testament or a book", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "shepherd");
    await page.locator('[data-testament="NT"]').click();
    await expect(page.locator('[data-testament="NT"]')).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => {
      const refs = await page.locator("#searchResults .search-ref").allTextContents();
      return refs.length > 0 && refs.every((r) => /^(Matthew|Mark|Luke|John|Acts|.*Peter|Jude|Revelation|Hebrews)/.test(r));
    }).toBe(true);
    await page.locator("#searchBook").selectOption({ label: "Psalms" });
    await expect.poll(async () => {
      const refs = await page.locator("#searchResults .search-ref").allTextContents();
      return refs.length > 0 && refs.every((r) => r.startsWith("Psalms "));
    }).toBe(true);
  });

  test("keyboard arrows and Enter open a result; empty state for nonsense", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "Jesus wept");
    await page.locator("#refSearch").press("ArrowDown");
    await expect(page.locator("#searchResults li.active")).toHaveCount(1);
    await page.locator("#refSearch").press("Enter");
    await page.waitForURL(/reader\.html\?book=John&chapter=11&verse=35/);

    await page.goto("/bible/index.html");
    await page.locator("#refSearch").fill("zzqx vvbn");
    await expect(page.locator("#searchResults .search-message.empty")).toContainText("No verses found");
  });

  test("load more shows the next page of results", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "love");
    await expect(page.locator("#searchResults li.search-result")).toHaveCount(20);
    await page.locator("#searchMore").click();
    await expect(page.locator("#searchResults li.search-result")).toHaveCount(40);
  });

  test("range reference highlights the verse range in the reader", async ({ page }) => {
    await page.goto("/bible/index.html");
    await search(page, "1 cor 13:4-7");
    await page.locator("#searchResults li.search-jump a").click();
    await page.waitForURL(/verse=4&verseEnd=7/);
    await expect(page.locator(".verse-item.highlight")).toHaveCount(4);
  });
});

test.describe("Bible search offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("works offline after the first search", async ({ page, context }) => {
    await stubNetwork(context);
    await page.goto("/bible/index.html");
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await search(page, "Jesus wept");
    await expect(page.locator("#searchResults li.search-result").first().locator(".search-ref")).toHaveText("John 11:35");
    await page.waitForFunction(async () => {
      const keys = await caches.keys();
      for (const k of keys) {
        const c = await caches.open(k);
        if (await c.match("/bible/search/kjv-search.bin.gz")) return true;
      }
      return false;
    });

    await context.setOffline(true);
    await page.reload();
    await search(page, "for God so loved");
    await expect(page.locator("#searchResults li.search-result").first().locator(".search-ref")).toHaveText("John 3:16");
    await context.setOffline(false);
  });
});
