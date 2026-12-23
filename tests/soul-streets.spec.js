// Street-snapped soul winning areas (Phase 3). LOADTEST fixtures only.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const ARTIFACTS = "/opt/cursor/artifacts";
const USERS = {
  "qa-admin": { name: "LOADTEST Admin", email: "admin@example.invalid", approved: true, role: "admin", leaderOf: ["Soul Winning"], ministries: ["Whole Church"] },
};
const TERRITORIES = {
  "LOADTEST-legacy-area": {
    name: "LOADTEST Legacy Area",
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
const STREETS = [
  { type: "Feature", id: "LOADTEST-n", properties: { name: "LOADTEST North" }, geometry: { type: "LineString", coordinates: [[-97.332, 37.688], [-97.328, 37.688]] } },
  { type: "Feature", id: "LOADTEST-e", properties: { name: "LOADTEST East" }, geometry: { type: "LineString", coordinates: [[-97.328, 37.688], [-97.328, 37.685]] } },
  { type: "Feature", id: "LOADTEST-s", properties: { name: "LOADTEST South" }, geometry: { type: "LineString", coordinates: [[-97.328, 37.685], [-97.332, 37.685]] } },
  { type: "Feature", id: "LOADTEST-w", properties: { name: "LOADTEST West" }, geometry: { type: "LineString", coordinates: [[-97.332, 37.685], [-97.332, 37.688]] } },
];

async function stubFirebase(page) {
  await page.addInitScript((seed) => { window.__LOADTEST_DB = seed; window.__SOUL_STREET_FIXTURE = seed.streets; }, {
    users: USERS, territories: TERRITORIES, streets: STREETS, writes: [],
  });
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `(function () {
        function db() { return window.__LOADTEST_DB; }
        function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }
        function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }
        function src(name) {
          var d = db();
          if (name === 'users') return d.users;
          if (name === 'soulWinningTerritories') return d.territories;
          return {};
        }
        function query(name) {
          var q = {
            where: function () { return q; }, orderBy: function () { return q; }, limit: function () { return q; },
            doc: function (id) { return docRef(name, id); },
            get: function () { return Promise.resolve(listSnap()); },
            onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(listSnap()); }, 0); return function () {}; },
            add: function (data) {
              var id = name === 'soulWinningTerritories' ? 'LOADTEST-new-area' : ('LOADTEST-' + name + '-' + ((db().writes || []).length + 1));
              if (name === 'soulWinningTerritories') db().territories[id] = data;
              db().writes.push({ op: 'add', collection: name, id: id, data: data });
              return Promise.resolve({ id: id });
            }
          };
          function listSnap() {
            var s = src(name);
            return snapList(Object.keys(s).map(function (k) { return snapDoc(k, s[k]); }));
          }
          return q;
        }
        function docRef(name, id) {
          return {
            id: id,
            get: function () { return Promise.resolve(snapDoc(id, src(name)[id] || null)); },
            set: function (data) { src(name)[id] = data; return Promise.resolve(); },
            update: function (data) {
              if (name === 'soulWinningTerritories') {
                db().territories[id] = Object.assign({}, db().territories[id] || {}, data);
                db().writes.push({ op: 'update', id: id, data: data });
              }
              return Promise.resolve();
            },
            delete: function () { return Promise.resolve(); },
            onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(snapDoc(id, src(name)[id] || null)); }, 0); return function () {}; },
            collection: function () { return query('sub'); }
          };
        }
        function firestore() { return { collection: function (n) { return query(n); }, batch: function () { return { delete: function () {}, commit: function () { return Promise.resolve(); } }; }, settings: function () {} }; }
        firestore.FieldValue = { serverTimestamp: function () { return new Date().toISOString(); } };
        window.firebase = window.firebase || {};
        window.firebase.firestore = firestore;
      })();`,
    })
  );
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `(function () {
        var u = ${JSON.stringify(USERS["qa-admin"])};
        var user = { uid: 'qa-admin', email: u.email, displayName: u.name, getIdToken: function () { return Promise.resolve('stub'); } };
        window.firebase = window.firebase || {};
        window.firebase.auth = function () { return { currentUser: user, onAuthStateChanged: function (cb) { setTimeout(function () { cb(user); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; };
      })();`,
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase.storage = function () { return { ref: function () { return {}; } }; };" }));
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase.messaging = function () { return {}; }; window.firebase.messaging.isSupported = function () { return Promise.resolve(false); };" }));
}

async function openMap(page) {
  await stubFirebase(page);
  await page.goto("/soul-winning.html");
  await page.locator("#leadName").waitFor({ timeout: 20_000 });
  await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMap && window.__soulMapTest.soulMap.map, null, { timeout: 30_000 });
  await page.locator('.tab-btn[data-tab="map"]').click();
  await page.waitForFunction(() => window.__soulMapTest.soulMap.map.loaded(), null, { timeout: 45_000 });
  await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.330, 37.6865], zoom: 16 }));
  await page.waitForTimeout(500);
}

async function saveShot(page, name) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name), fullPage: true });
}

async function tapCorner(page, lng, lat) {
  await page.evaluate(({ lng, lat }) => {
    window.__soulMapTest.soulMap._addDrawVertex({ lat: lat, lng: lng });
  }, { lng, lat });
}

test.describe("street-snapped soul winning areas", () => {
  test("four taps snap to streets and follow the block", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Draw area" }).click();
    await tapCorner(page, -97.33208, 37.68805);
    await tapCorner(page, -97.32805, 37.68804);
    await tapCorner(page, -97.32804, 37.68505);
    const mid = await page.evaluate(() => window.__soulMapTest.soulMap.drawPoints);
    expect(mid.length).toBeGreaterThanOrEqual(3);
    mid.forEach((p) => {
      const onStreet = Math.abs(p.lat - 37.688) < 0.0003 || Math.abs(p.lat - 37.685) < 0.0003 || Math.abs(p.lng + 97.332) < 0.0003 || Math.abs(p.lng + 97.328) < 0.0003;
      expect(onStreet).toBe(true);
    });
    await tapCorner(page, -97.33204, 37.68506);
    await saveShot(page, "soul-snap-drawing.png");
    await page.getByRole("button", { name: "Finish area" }).click();
    await expect(page.locator("#territoryModal")).toHaveClass(/open/);
    const pts = await page.evaluate(() => window.pendingShape);
    expect(pts.length).toBeGreaterThanOrEqual(4);
    pts.forEach((p) => {
      const onStreet = Math.abs(p.lat - 37.688) < 0.0003 || Math.abs(p.lat - 37.685) < 0.0003 || Math.abs(p.lng + 97.332) < 0.0003 || Math.abs(p.lng + 97.328) < 0.0003;
      expect(onStreet).toBe(true);
    });
  });

  test("undo and cancel drawing", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Draw area" }).click();
    await tapCorner(page, -97.332, 37.688);
    await tapCorner(page, -97.328, 37.688);
    await page.getByRole("button", { name: "Undo point" }).click();
    const afterUndo = await page.evaluate(() => window.__soulMapTest.soulMap.drawAnchors.length);
    expect(afterUndo).toBe(1);
    await page.getByRole("button", { name: "Cancel draw" }).click();
    const drawing = await page.evaluate(() => window.__soulMapTest.soulMap.drawing);
    expect(drawing).toBe(false);
  });

  test("straight-line fallback does not require streets", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => { window.__SOUL_STREET_FIXTURE = []; });
    await page.getByRole("button", { name: "Straight line" }).click();
    await page.getByRole("button", { name: "Draw area" }).click();
    await tapCorner(page, -97.331, 37.687);
    await tapCorner(page, -97.329, 37.687);
    await tapCorner(page, -97.330, 37.686);
    const pts = await page.evaluate(() => window.__soulMapTest.soulMap.drawPoints);
    expect(pts.length).toBe(3);
    expect(pts[0].lat).toBeCloseTo(37.687, 5);
  });

  test("save writes points and streetSnap", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Draw area" }).click();
    await tapCorner(page, -97.332, 37.688);
    await tapCorner(page, -97.328, 37.688);
    await tapCorner(page, -97.328, 37.685);
    await tapCorner(page, -97.332, 37.685);
    await page.getByRole("button", { name: "Finish area" }).click();
    await page.locator("#terrName").fill("LOADTEST Snapped Block");
    await page.locator("#terrPersonSearch").fill("LOADTEST");
    await page.locator(".person-result-item[data-uid]").first().click();
    await page.getByRole("button", { name: "Assign area" }).click();
    await expect(page.locator("#toast")).toContainText("Area assigned", { timeout: 10_000 });
    const saved = await page.evaluate(() => {
      const writes = window.__LOADTEST_DB.writes || [];
      const add = writes.filter((w) => w.op === "add" && w.collection === "soulWinningTerritories").pop();
      const data = add ? add.data : window.__LOADTEST_DB.territories["LOADTEST-new-area"];
      return JSON.parse(JSON.stringify(data || null));
    });
    expect(saved.points.length).toBeGreaterThanOrEqual(4);
    expect(saved.streetSnap.version).toBe(1);
    expect(saved.streetSnap.segments.length).toBeGreaterThan(0);
    await page.evaluate((area) => {
      window.territories = [area];
      window.renderTerritoriesOnMap();
      window.__soulMapTest.soulMap.map.fitBounds([[-97.333, 37.684], [-97.327, 37.689]], { padding: 24, duration: 0 });
    }, Object.assign({ id: "LOADTEST-new-area", status: "open", assignedUids: ["qa-admin"] }, saved));
    await page.waitForTimeout(600);
    await saveShot(page, "soul-snap-zone-light.png");
    await page.locator("#mapStyleDark").click();
    await page.waitForTimeout(800);
    await saveShot(page, "soul-snap-zone-dark.png");
  });

  test("legacy unsnapped area still renders", async ({ page }) => {
    await openMap(page);
    await expect(page.locator("#territoriesList")).toContainText("LOADTEST Legacy Area");
    await page.evaluate(() => window.__soulMapTest.soulMap.map.fitBounds([[-97.336, 37.683], [-97.325, 37.692]], { padding: 20, duration: 0 }));
    await page.waitForFunction(() => window.__soulMapTest.soulMap.map.queryRenderedFeatures({ layers: ["soul-territories-fill"] }).length > 0, null, { timeout: 15_000 });
  });

  test("locate me with granted and denied permission", async ({ page, context }) => {
    await openMap(page);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 37.6872, longitude: -97.3301, accuracy: 18 });
    await page.getByRole("button", { name: "Locate me" }).click();
    await expect(page.locator("#toast")).toContainText("Location found", { timeout: 10_000 });
    await page.waitForFunction(() => {
      const src = window.__soulMapTest.soulMap.map.getSource("soul-locate");
      return src && window.__soulMapTest.soulMap.map.queryRenderedFeatures({ layers: ["soul-locate-dot"] }).length > 0;
    }, null, { timeout: 10_000 });
    await saveShot(page, "soul-locate-me.png");

    await page.evaluate(() => {
      navigator.geolocation.getCurrentPosition = function (_ok, err) { err({ code: 1, message: "denied" }); };
    });
    await page.getByRole("button", { name: "Locate me" }).click();
    await expect(page.locator("#toast")).toContainText("Location permission denied", { timeout: 8_000 });
  });
});
