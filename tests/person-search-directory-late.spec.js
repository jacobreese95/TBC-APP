// fix/person-search-directory-late: if the user types into #personSearch before the approved-member
// directory (loadDirectory) has loaded, the matches must appear once the directory arrives, without
// typing again. Firebase is stubbed; the approved-users query is held until the test releases it.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const USERS = {
  "qa-leader": { name: "LOADTEST Leader", email: "leader@example.invalid", approved: true, role: "leader", leaderOf: ["Music Ministry"], ministries: ["Whole Church", "Music Ministry"] },
  "qa-m1": { name: "LOADTEST-feat-m1", email: "m1@example.invalid", approved: true, role: "member", ministries: ["Whole Church", "Music Ministry"] },
  "qa-m2": { name: "LOADTEST-feat-m2", email: "m2@example.invalid", approved: true, role: "member", ministries: ["Whole Church", "Music Ministry"] },
};

async function stubFirebase(page) {
  const src = fs.readFileSync(path.join(__dirname, "series-edit-assignee.spec.js"), "utf8");
  // Reuse the series-edit-assignee Firestore stub, but hold the approved-users directory query.
  const m = src.match(/body: \[([\s\S]*?)\]\.join\("\\n"\)/);
  if (!m) throw new Error("stub not found");
  let lines = eval("[" + m[1] + "]");
  lines = lines.map((l) =>
    l === '    get: function () { return Promise.resolve(listSnap()); },'
      ? '    get: function () { var self = this; if (col === "users") { window.__dirRequested = true; return window.__dirGate.then(function () { window.__dirResolved = true; return listSnap(); }); } return Promise.resolve(listSnap()); },'
      : l
  );
  await page.addInitScript(() => {
    window.__dirResolved = false;
    window.__dirGate = new Promise((res) => { window.__releaseDir = res; });
  });
  await page.route("**/firebase-firestore-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: lines.join("\n") }));
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "(function () { var u = { uid: 'qa-leader', email: 'leader@example.invalid', displayName: 'LOADTEST Leader', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } }; window.firebase = window.firebase || {}; window.firebase.auth = function () { return { currentUser: u, onAuthStateChanged: function (cb) { setTimeout(function () { cb(u); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; }; })();" })
  );
  await page.route("**/firebase-storage-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route(/fonts\.googleapis\.com/, (route) => route.fulfill({ contentType: "text/css", body: "" }));
}

for (const vp of [{ w: 1280, h: 900 }, { w: 390, h: 844 }]) {
  test(`person search typed before the directory loads shows the match once it arrives (${vp.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await stubFirebase(page);
    await page.goto("/calendar.html");
    await page.locator("#personSearch").waitFor({ state: "visible", timeout: 15_000 });
    await expect.poll(() => page.evaluate(() => window.__dirRequested === true)).toBe(true);
    await expect.poll(() => page.evaluate(() => { const i = document.getElementById("personSearch"); return i.dataset.musicEnhanced === "1"; })).toBe(true);
    expect(await page.evaluate(() => directory.length)).toBe(0);

    // Type while the directory is still loading.
    await page.locator("#personSearch").click();
    await page.keyboard.type("LOADTEST-feat-m1", { delay: 10 });
    await expect(page.locator("#personSearch")).toHaveValue("LOADTEST-feat-m1");
    await expect(page.locator("#personResults .person-result-item[data-uid]")).toHaveCount(0);

    // Directory arrives: the match must appear without typing again.
    await page.evaluate(() => window.__releaseDir());
    await expect.poll(() => page.evaluate(() => directory.length)).toBeGreaterThan(0);
    await expect(page.locator("#personResults .person-result-item[data-uid]", { hasText: "LOADTEST-feat-m1" })).toBeVisible();
    await expect(page.locator("#personSearch")).toHaveValue("LOADTEST-feat-m1");
    expect(await page.evaluate(() => document.activeElement === document.getElementById("personSearch"))).toBe(true);
  });
}
