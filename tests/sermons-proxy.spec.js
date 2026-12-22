// Sermons page: streams load through the Worker proxy /api/youtube (stubbed here), and any
// upstream error or timeout shows the friendly fallback with a link to the church's channel.
const { test, expect } = require("@playwright/test");
const { stubYoutubeProxy } = require("./smoke-helpers");

const CHANNEL = "https://www.youtube.com/channel/UCQqlzMIDobV23YjacOZysSg";
const MSG = "Sermons are temporarily unavailable \u2014 watch on YouTube";

test("sermons: stubbed 200 from the proxy renders the streams, with no key box", async ({ page }) => {
  const direct = [];
  page.on("request", (r) => { if (/googleapis\.com\/youtube/.test(r.url())) direct.push(r.url()); });
  await stubYoutubeProxy(page, "ok");
  await page.goto("/sermons.html");
  await expect(page.locator("#featured .stream-hero")).toBeVisible();
  await expect(page.locator("#recentList .stream-card")).toHaveCount(2);
  await expect(page.locator("#apiSetup")).toHaveCount(0);
  await expect(page.locator("#apiKeyInput")).toHaveCount(0);
  expect(direct).toEqual([]);
  const html = await page.content();
  expect(html).not.toMatch(/AIza/);
});

for (const mode of ["403", "timeout"]) {
  test(`sermons: ${mode} from the proxy shows the friendly fallback`, async ({ page }) => {
    test.setTimeout(60_000);
    await stubYoutubeProxy(page, mode);
    await page.goto("/sermons.html");
    const featured = page.locator("#featured");
    await expect(featured).toContainText(MSG, { timeout: mode === "timeout" ? 25_000 : 10_000 });
    const link = featured.getByRole("link", { name: "watch on YouTube" });
    await expect(link).toHaveAttribute("href", CHANNEL);
    const text = await featured.innerText();
    expect(text).not.toMatch(/403|PERMISSION|error|failed|AbortError/i);
    await expect(page.locator("#streamError")).toBeHidden();
  });
}
