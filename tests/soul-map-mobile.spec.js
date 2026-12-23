// Soul winning map toolbar on phone and desktop. LOADTEST fixtures only.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const ARTIFACTS = "/opt/cursor/artifacts";
const USERS = {
  "qa-admin": {
    name: "LOADTEST Admin",
    email: "admin@example.invalid",
    approved: true,
    role: "admin",
    ministries: ["Whole Church"],
    leaderOf: ["Soul Winning"],
  },
};
const LEADS = {
  "LOADTEST-lead-1": {
    name: "LOADTEST Lead One",
    address: "LOADTEST 100 Main St",
    status: "new",
    lat: 37.6872,
    lng: -97.3301,
    createdByUid: "qa-admin",
  },
};
const TERRITORIES = {
  "LOADTEST-area-1": {
    name: "LOADTEST Area North",
    status: "open",
    points: [
      { lat: 37.6905, lng: -97.3345 },
      { lat: 37.6905, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3345 },
    ],
    assignedPeople: [{ uid: "qa-admin", name: "LOADTEST Admin", responseStatus: "accepted" }],
    assignedUids: ["qa-admin"],
  },
};
const ASSIGNMENTS = {
  "LOADTEST-assign-1": {
    assignedToUid: "qa-admin",
    territoryId: "LOADTEST-area-1",
    territoryName: "LOADTEST Area North",
    createdByName: "LOADTEST Leader",
    notes: "LOADTEST please cover this block",
    status: "pending",
  },
};

async function stubFirebase(page) {
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };",
    })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body:
        "(function () {\n" +
        "var USERS = " + JSON.stringify(USERS) + ";\n" +
        "var LEADS = " + JSON.stringify(LEADS) + ";\n" +
        "var TERRITORIES = " + JSON.stringify(TERRITORIES) + ";\n" +
        "var ASSIGNMENTS = " + JSON.stringify(ASSIGNMENTS) + ";\n" +
        [
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
          "function collectionData(name) {",
          "  if (name === 'users') return USERS;",
          "  if (name === 'soulWinningLeads') return LEADS;",
          "  if (name === 'soulWinningTerritories') return TERRITORIES;",
          "  if (name === 'soulWinningAssignments') return ASSIGNMENTS;",
          "  return {};",
          "}",
          "function query(name, filters) { filters = filters || [];",
          "  var q = {",
          "    where: function (f, op, v) { return query(name, filters.concat([[f, op, v]])); }, orderBy: function () { return q; }, limit: function () { return q; },",
          "    doc: function (id) { return docRef(name, id); },",
          "    get: function () { return Promise.resolve(listSnap()); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(listSnap()); }, 0); return function () {}; },",
          "    add: function () { return Promise.resolve({ id: 'LOADTEST-new' }); }",
          "  };",
          "  function listSnap() {",
          "    var src = collectionData(name);",
          "    var docs = Object.keys(src).map(function (k) { return snapDoc(k, src[k]); });",
          "    filters.forEach(function (f) { if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; }); });",
          "    return snapList(docs);",
          "  }",
          "  return q;",
          "}",
          "function docRef(name, id) {",
          "  var src = collectionData(name);",
          "  return {",
          "    id: id,",
          "    get: function () { return Promise.resolve(snapDoc(id, src[id] || null)); },",
          "    set: function () { return Promise.resolve(); }, update: function (data) { var src = collectionData(name); if (src[id]) Object.keys(data || {}).forEach(function (k) { src[id][k] = data[k]; }); return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(snapDoc(id, src[id] || null)); }, 0); return function () {}; },",
          "    collection: function (sub) { return query(sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, batch: function () { return { delete: function () {}, commit: function () { return Promise.resolve(); } }; }, settings: function () {} }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return new Date(); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
          "window.firebase = window.firebase || {};",
          "window.firebase.firestore = firestore;",
          "})();",
        ].join("\n"),
    })
  );
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: [
        "(function () {",
        "  var u = " + JSON.stringify(USERS["qa-admin"]) + ";",
        "  var user = { uid: 'qa-admin', email: u.email, displayName: u.name, emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } };",
        "  function auth() { return { currentUser: user,",
        "    onAuthStateChanged: function (cb) { setTimeout(function () { cb(user); }, 0); return function () {}; },",
        "    signOut: function () { return Promise.resolve(); } }; }",
        "  window.firebase = window.firebase || {};",
        "  window.firebase.auth = auth;",
        "})();",
      ].join("\n"),
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return { getDownloadURL: function () { return Promise.resolve(''); } }; } }; };",
    })
  );
  await page.route("**/firebase-messaging-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.firebase = window.firebase || {}; window.firebase.messaging = function () { return { onMessage: function () {} }; }; window.firebase.messaging.isSupported = function () { return Promise.resolve(false); };",
    })
  );
}

async function openMap(page) {
  await stubFirebase(page);
  await page.goto("/soul-winning.html");
  await page.locator("#leadName").waitFor({ timeout: 20_000 });
  await page.locator('.tab-btn[data-tab="map"]').click();
  await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMap && window.__soulMapTest.soulMap.map, null, { timeout: 30_000 });
  await page.waitForTimeout(400);
}

async function mapBox(page) {
  return page.evaluate(() => {
    const map = document.getElementById("map");
    const r = map.getBoundingClientRect();
    return { top: r.top, height: r.height, bottom: r.bottom, vh: window.innerHeight, scrollY: window.scrollY };
  });
}

test.describe("soul map mobile toolbar", () => {
  test("phone map is on the first screen and Area tools collapse", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMap(page);
    await expect(page.locator("#assignmentsToggle")).toBeVisible();
    await expect(page.locator("#assignmentsToggle")).toHaveText("Area assignments (1 pending)");
    await expect(page.getByRole("button", { name: "Accept" })).toBeHidden();
    const box = await mapBox(page);
    const visible = Math.max(0, Math.min(box.bottom, box.vh) - Math.max(box.top, 0));
    expect(box.scrollY).toBe(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeLessThanOrEqual(340);
    expect(box.top).toBeLessThanOrEqual(box.vh * 0.4);
    expect(visible).toBeGreaterThanOrEqual(box.height * 0.5);
    await page.locator("#assignmentsToggle").click();
    await expect(page.locator("#assignmentsToggle")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Decline" })).toBeVisible();
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(page.locator("#toast")).toContainText("Area accepted");
    await page.locator("#assignmentsToggle").click();
    await expect(page.getByRole("button", { name: "Accept" })).toBeHidden();
    await expect(page.locator("#filterAll")).toBeVisible();
    await expect(page.locator("#filterMine")).toBeVisible();
    await expect(page.locator("#filterPrayer")).toBeVisible();
    await expect(page.locator("#coverageToggle")).toBeVisible();
    const filterLayout = await page.locator("#panel-map .map-filter-row").evaluate((row) => ({
      nowrap: getComputedStyle(row).flexWrap === "nowrap",
      scrollable: row.scrollWidth >= row.clientWidth,
    }));
    expect(filterLayout.nowrap).toBe(true);
    await expect(page.locator("#areaToolsToggle")).toBeVisible();
    await expect(page.getByRole("button", { name: "Draw area" })).toBeHidden();
    await expect(page.locator("#mapStyleLight")).toBeHidden();
    await expect(page.locator("#mapStyleToggle")).toBeVisible();
    await expect(page.locator("#locateMeBtn")).toBeVisible();
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "soul_map_phone_after.png"), fullPage: false });

    await page.locator("#areaToolsToggle").click();
    await expect(page.locator("#areaToolsToggle")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: "Draw area" })).toBeVisible();
    await expect(page.locator("#backfillHouseAccessBtn")).toBeVisible();
    await page.locator("#areaToolsToggle").click();
    await expect(page.locator("#areaToolsToggle")).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("button", { name: "Draw area" })).toBeHidden();
  });

  test("phone draw mode keeps Finish, Undo, Straight line, and Cancel visible", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openMap(page);
    await page.locator("#areaToolsToggle").click();
    await page.getByRole("button", { name: "Draw area" }).click();
    await expect(page.locator("#areaToolsToggle")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#drawModeBar")).toBeVisible();
    await expect(page.locator("#drawModeBar").getByRole("button", { name: "Finish area" })).toBeVisible();
    await expect(page.locator("#drawModeBar").getByRole("button", { name: "Undo point" })).toBeVisible();
    await expect(page.locator("#drawModeBar").getByRole("button", { name: "Straight line" })).toBeVisible();
    await expect(page.locator("#drawModeBar").getByRole("button", { name: "Cancel draw" })).toBeVisible();
    await expect(page.locator("#mapTools")).toBeHidden();
    await expect(page.locator("#mapTools").getByRole("button", { name: "Draw area" })).toBeHidden();
    await expect(page.locator("#mapTools").getByRole("button", { name: "Finish area" })).toBeHidden();
    await expect(page.locator("#mapTools").getByRole("button", { name: "Undo point" })).toBeHidden();
    await expect(page.locator("#mapTools").getByRole("button", { name: "Cancel draw" })).toBeHidden();
    await expect(page.locator("#mapTools").getByRole("button", { name: "Straight line" })).toBeHidden();
    expect(await page.getByRole("button", { name: "Finish area" }).count()).toBe(1);
    expect(await page.getByRole("button", { name: "Undo point" }).count()).toBe(1);
    await page.screenshot({ path: path.join(ARTIFACTS, "soul_map_phone_draw_mode.png"), fullPage: false });
    await page.locator("#drawModeBar").getByRole("button", { name: "Cancel draw" }).click();
    await expect(page.locator("#drawModeBar")).toBeHidden();
  });

  test("desktop map toolbar stays expanded", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openMap(page);
    await expect(page.locator("#areaToolsToggle")).toBeHidden();
    await expect(page.locator("#mapStyleToggle")).toBeHidden();
    await expect(page.locator("#mapStyleLight")).toBeVisible();
    await expect(page.locator("#mapStyleDark")).toBeVisible();
    await expect(page.locator("#locateMeBtn")).toBeVisible();
    await expect(page.getByRole("button", { name: "Draw area" })).toBeVisible();
    await expect(page.locator("#backfillHouseAccessBtn")).toBeVisible();
    await expect(page.locator("#mapHint")).toBeVisible();
    const box = await mapBox(page);
    expect(box.height).toBeGreaterThan(300);
    expect(box.height).toBeLessThan(420);
  });
});
