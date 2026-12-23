// Soul winning MapLibre map (Phase 1). Firebase is stubbed with LOADTEST data.
// OpenFreeMap tiles load over the network; address lookup is mocked.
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
    phone: "3165550100",
    address: "LOADTEST 100 Main St",
    status: "new",
    notes: "LOADTEST notes",
    lat: 37.6872,
    lng: -97.3301,
    createdByUid: "qa-admin",
    createdByName: "LOADTEST Admin",
  },
};

const TERRITORIES = {
  "LOADTEST-area-1": {
    name: "LOADTEST Area North",
    notes: "LOADTEST block",
    status: "open",
    points: [
      { lat: 37.6905, lng: -97.3345 },
      { lat: 37.6905, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3345 },
    ],
    assignedPeople: [{ uid: "qa-admin", name: "LOADTEST Admin", responseStatus: "accepted" }],
    assignedUids: ["qa-admin"],
    createdByUid: "qa-admin",
    createdByName: "LOADTEST Admin",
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
        [
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
          "function collectionData(name) {",
          "  if (name === 'users') return USERS;",
          "  if (name === 'soulWinningLeads') return LEADS;",
          "  if (name === 'soulWinningTerritories') return TERRITORIES;",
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
          "    set: function () { return Promise.resolve(); }, update: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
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

async function openSoulMap(page) {
  await stubFirebase(page);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto("/soul-winning.html");
  await page.locator("#leadName").waitFor({ timeout: 20_000 });
  await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMapAdd && window.__soulMapTest.soulMapAdd.map, null, { timeout: 30_000 });
  return errors;
}

async function waitMapIdle(page, which) {
  await page.waitForFunction((key) => {
    const pack = window.__soulMapTest;
    const sm = pack && pack[key];
    return sm && sm.map && sm.map.loaded();
  }, which, { timeout: 45_000 });
  await page.waitForTimeout(800);
}

async function saveShot(page, name) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  const dest = path.join(ARTIFACTS, name);
  await page.screenshot({ path: dest, fullPage: true });
  return dest;
}

test.describe("soul winning MapLibre map", () => {
  test("map loads with MapLibre and no Leaflet errors", async ({ page }) => {
    const errors = await openSoulMap(page);
    expect(await page.evaluate(() => typeof window.maplibregl)).toBe("object");
    expect(await page.evaluate(() => typeof window.L)).toBe("undefined");
    expect(await page.evaluate(() => typeof window.pmtiles)).toBe("object");
    await expect(page.locator("#mapAdd canvas.maplibregl-canvas")).toBeVisible();
    await waitMapIdle(page, "soulMapAdd");
    const leafletErrors = errors.filter((e) => /leaflet/i.test(e));
    expect(leafletErrors, leafletErrors.join(" | ")).toEqual([]);
    await saveShot(page, "soul-map-light.png");
  });

  test("dark/light style toggle", async ({ page }) => {
    await openSoulMap(page);
    await waitMapIdle(page, "soulMapAdd");
    await page.locator("#mapStyleDarkAdd").click();
    await page.waitForFunction(() => window.__soulMapTest.soulMapAdd.styleName === "dark");
    await waitMapIdle(page, "soulMapAdd");
    const bg = await page.evaluate(() => {
      const map = window.__soulMapTest.soulMapAdd.map;
      const layer = map.getLayer("background");
      return layer ? map.getPaintProperty("background", "background-color") : null;
    });
    expect(String(bg).toLowerCase()).toContain("1b1f24");
    await saveShot(page, "soul-map-dark.png");
    await page.locator("#mapStyleLightAdd").click();
    await page.waitForFunction(() => window.__soulMapTest.soulMapAdd.styleName === "light");
    await waitMapIdle(page, "soulMapAdd");
    await saveShot(page, "soul-map-light-after-toggle.png");
  });

  test("building click shows a popup", async ({ page }) => {
    await openSoulMap(page);
    await page.locator('.tab-btn[data-tab="map"]').click();
    await waitMapIdle(page, "soulMap");
    await page.evaluate(() => {
      const map = window.__soulMapTest.soulMap.map;
      map.jumpTo({ center: [-97.3370, 37.6865], zoom: 16.5 });
    });
    await waitMapIdle(page, "soulMap");
    const hit = await page.evaluate(() => window.__soulMapTest.soulMap.findRendered("building"));
    expect(hit, "expected a rendered building footprint in downtown Wichita").toBeTruthy();
    await page.evaluate((h) => {
      const sm = window.__soulMapTest.soulMap;
      sm.inspectAt([h.point.x, h.point.y], h.lngLat);
    }, hit);
    await expect(page.locator(".soul-map-popup[data-kind='building']")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".soul-map-popup[data-kind='building']")).toContainText("Building");
    await saveShot(page, "soul-map-building-popup.png");
  });

  test("street click shows a popup", async ({ page }) => {
    await openSoulMap(page);
    await page.locator('.tab-btn[data-tab="map"]').click();
    await waitMapIdle(page, "soulMap");
    await page.evaluate(() => {
      const map = window.__soulMapTest.soulMap.map;
      map.jumpTo({ center: [-97.3370, 37.6865], zoom: 16 });
    });
    await waitMapIdle(page, "soulMap");
    const hit = await page.evaluate(() => window.__soulMapTest.soulMap.findRendered("street"));
    expect(hit, "expected a rendered street in downtown Wichita").toBeTruthy();
    await page.evaluate((h) => {
      const sm = window.__soulMapTest.soulMap;
      sm.inspectAt([h.point.x, h.point.y], h.lngLat);
    }, hit);
    await expect(page.locator(".soul-map-popup[data-kind='street']")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".soul-map-popup[data-kind='street']")).toContainText("Class:");
    await saveShot(page, "soul-map-street-popup.png");
  });

  test("existing territories and leads render", async ({ page }) => {
    await openSoulMap(page);
    await page.locator('.tab-btn[data-tab="map"]').click();
    await waitMapIdle(page, "soulMap");
    await expect(page.locator("#territoriesList")).toContainText("LOADTEST Area North");
    await expect(page.locator("#territoriesList")).toContainText("LOADTEST Admin");
    await page.evaluate(() => {
      window.__soulMapTest.soulMap.map.fitBounds([[-97.336, 37.683], [-97.325, 37.692]], { padding: 24, duration: 0 });
    });
    await waitMapIdle(page, "soulMap");
    await page.waitForFunction(() => {
      const map = window.__soulMapTest.soulMap.map;
      const terr = map.queryRenderedFeatures({ layers: ["soul-territories-fill"] });
      const leads = map.queryRenderedFeatures({ layers: ["soul-leads-circle"] });
      return terr.length > 0 && leads.length > 0;
    }, null, { timeout: 15_000 });
    await saveShot(page, "soul-map-territories.png");
  });

  test("address lookup still works", async ({ page }) => {
    await stubFirebase(page);
    await page.route("https://photon.komoot.io/**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          features: [{ geometry: { coordinates: [-97.3301, 37.6872] } }],
        }),
      })
    );
    await page.route("https://nominatim.openstreetmap.org/**", (route) =>
      route.fulfill({ contentType: "application/json", body: "[]" })
    );
    await page.goto("/soul-winning.html");
    await page.locator("#leadName").waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMapAdd, null, { timeout: 30_000 });
    await page.locator("#leadAddress").fill("LOADTEST 100 Main");
    await page.getByRole("button", { name: "Find on Map" }).click();
    await expect(page.locator("#toast")).toContainText("Pin placed", { timeout: 10_000 });
    const pin = await page.evaluate(() => ({ lat: window.pinLat, lng: window.pinLng }));
    expect(pin.lat).toBeCloseTo(37.6872, 3);
    expect(pin.lng).toBeCloseTo(-97.3301, 3);
  });
});
