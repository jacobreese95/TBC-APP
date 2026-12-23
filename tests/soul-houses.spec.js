// Soul winning house pins and visit log (Phase 2). Firebase stub uses LOADTEST data only.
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
const HOUSES = {
  "LOADTEST-house-seed": {
    address: "LOADTEST Seed House",
    normalizedAddress: "loadtest seed house",
    addressKey: "LOADTEST-house-seed",
    lat: 37.6880,
    lng: -97.3310,
    territoryIds: ["LOADTEST-area-1"],
    assignedUids: ["qa-admin"],
    lastOutcome: "follow_up",
    lastVisitorNames: ["LOADTEST Admin"],
    summaryBullets: ["Follow up · LOADTEST Admin", "LOADTEST come back Saturday"],
    visitCount: 1,
    legacyLeadIds: [],
    prayerRequest: false,
  },
};

async function stubFirebase(page) {
  await page.addInitScript((seed) => {
    window.__LOADTEST_DB = seed;
  }, { users: USERS, leads: LEADS, territories: TERRITORIES, houses: HOUSES, visits: { "LOADTEST-house-seed": [{ id: "LOADTEST-visit-1", outcome: "follow_up", notes: "LOADTEST come back Saturday", visitorNames: ["LOADTEST Admin"], visitorUids: ["qa-admin"], createdByUid: "qa-admin", createdAt: "2026-12-22T18:00:00Z" }] } });

  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };",
    })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `(function () {
        function db() { return window.__LOADTEST_DB; }
        function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }
        function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }
        function collectionMap(name, houseId) {
          var d = db();
          if (name === 'users') return d.users;
          if (name === 'soulWinningLeads') return d.leads;
          if (name === 'soulWinningTerritories') return d.territories;
          if (name === 'soulWinningHouses' && !houseId) return d.houses;
          if (name === 'soulWinningPeopleMet') { d.people = d.people || {}; return d.people; }
          if (name === 'soulWinningDecisions') { d.decisions = d.decisions || {}; return d.decisions; }
          if (name === 'soulWinningResearchRequests') { d.research = d.research || {}; return d.research; }
          if (name === 'soulWinningAssignments') { d.assignments = d.assignments || {}; return d.assignments; }
          if (name === 'visits' && houseId) {
            d.visits[houseId] = d.visits[houseId] || [];
            var out = {};
            d.visits[houseId].forEach(function (v) { out[v.id] = v; });
            return out;
          }
          return {};
        }
        function notify(name) {
          (window.__LOADTEST_LISTENERS || []).forEach(function (fn) { fn(name); });
        }
        function query(name, filters, houseId) {
          filters = filters || [];
          var q = {
            where: function (f, op, v) { return query(name, filters.concat([[f, op, v]]), houseId); },
            orderBy: function () { return q; },
            limit: function () { return q; },
            doc: function (id) { if (!id) id = 'LOADTEST-' + Math.random().toString(16).slice(2); return docRef(name, id, houseId); },
            get: function () {
              if (name !== 'visits') return Promise.resolve(listSnap());
              window.__LOADTEST_VISIT_INFLIGHT = (window.__LOADTEST_VISIT_INFLIGHT || 0) + 1;
              window.__LOADTEST_VISIT_MAX = Math.max(window.__LOADTEST_VISIT_MAX || 0, window.__LOADTEST_VISIT_INFLIGHT);
              window.__LOADTEST_VISIT_GETS = (window.__LOADTEST_VISIT_GETS || 0) + 1;
              var failIds = window.__LOADTEST_FAIL_VISIT_HOUSES || [];
              var delay = window.__LOADTEST_VISIT_DELAY || 0;
              var finish = function () {
                window.__LOADTEST_VISIT_INFLIGHT -= 1;
                if (failIds.indexOf(houseId) !== -1) return Promise.reject(new Error('LOADTEST visit read failed'));
                return listSnap();
              };
              if (!delay) return Promise.resolve().then(finish);
              return new Promise(function (resolve) { setTimeout(resolve, delay); }).then(finish);
            },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              var fire = function () { cb(listSnap()); };
              setTimeout(fire, 0);
              window.__LOADTEST_LISTENERS = window.__LOADTEST_LISTENERS || [];
              window.__LOADTEST_LISTENERS.push(function (changed) { if (changed === name || changed === 'visits') fire(); });
              return function () {};
            },
            add: function (data) {
              var id = 'LOADTEST-' + Math.random().toString(16).slice(2);
              return q.doc(id).set(data).then(function () { return { id: id }; });
            }
          };
          function listSnap() {
            var src = collectionMap(name, houseId);
            var docs = Object.keys(src).map(function (k) { return snapDoc(k, src[k]); });
            filters.forEach(function (f) {
              if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; });
              if (f[1] === 'array-contains') docs = docs.filter(function (d) { return (d.data()[f[0]] || []).indexOf(f[2]) !== -1; });
            });
            return snapList(docs);
          }
          return q;
        }
        function docRef(name, id, houseId) {
          return {
            id: id,
            get: function () {
              var src = collectionMap(name, houseId);
              return Promise.resolve(snapDoc(id, src[id] || null));
            },
            set: function (data) {
              if (name === 'soulWinningHouses') db().houses[id] = Object.assign({ addressKey: id }, data);
              if (name === 'soulWinningResearchRequests') {
                db().research = db().research || {};
                db().research[id] = data;
              }
              notify(name);
              return Promise.resolve();
            },
            update: function (data) {
              if (window.__LOADTEST_FAIL_UPDATE) return Promise.reject(new Error('LOADTEST resync failed'));
              if (window.SoulStreets && SoulStreets.firestoreValueHasNestedArray(data)) {
                return Promise.reject(new Error('Function DocumentReference.update() called with invalid data. Nested arrays are not supported'));
              }
              var src = collectionMap(name, houseId);
              window.__LOADTEST_WRITES = window.__LOADTEST_WRITES || [];
              window.__LOADTEST_WRITES.push({ collection: name, id: id, data: data });
              if (src[id]) {
                Object.keys(data).forEach(function (key) {
                  var val = data[key];
                  if (val && val.__arrayUnion) {
                    var cur = Array.isArray(src[id][key]) ? src[id][key].slice() : [];
                    val.__arrayUnion.forEach(function (item) { if (cur.indexOf(item) === -1) cur.push(item); });
                    src[id][key] = cur;
                  } else {
                    src[id][key] = val;
                  }
                });
              }
              notify(name);
              return Promise.resolve();
            },
            delete: function () {
              var src = collectionMap(name, houseId);
              delete src[id];
              notify(name);
              return Promise.resolve();
            },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              setTimeout(function () {
                var src = collectionMap(name, houseId);
                cb(snapDoc(id, src[id] || null));
              }, 0);
              return function () {};
            },
            collection: function (sub) { return query(sub, [], id); }
          };
        }
        function firestore() {
          return {
            collection: function (n) { return query(n); },
            batch: function () {
              var ops = [];
              return {
                set: function (ref, data) { ops.push(function () { return ref.set(data); }); },
                update: function (ref, data) { ops.push(function () { return ref.update(data); }); },
                delete: function () {},
                commit: function () { return Promise.all(ops.map(function (fn) { return fn(); })); }
              };
            },
            settings: function () {}
          };
        }
        firestore.FieldValue = { serverTimestamp: function () { return new Date().toISOString(); }, arrayUnion: function () { return { __arrayUnion: Array.prototype.slice.call(arguments) }; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };
        var _docSet = docRef;
        docRef = function (name, id, houseId) {
          var ref = _docSet(name, id, houseId);
          if (name === 'visits') {
            ref.set = function (data) {
              var d = db();
              d.visits[houseId] = d.visits[houseId] || [];
              d.visits[houseId].push(Object.assign({ id: id }, data));
              notify('visits');
              notify('soulWinningHouses');
              return Promise.resolve();
            };
          }
          return ref;
        };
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
        var user = { uid: 'qa-admin', email: u.email, displayName: u.name, emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } };
        function auth() { return { currentUser: user, onAuthStateChanged: function (cb) { setTimeout(function () { cb(user); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; }
        window.firebase = window.firebase || {};
        window.firebase.auth = auth;
      })();`,
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return {}; } }; };" })
  );
  await page.route("**/firebase-messaging-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.messaging = function () { return { onMessage: function () {} }; }; window.firebase.messaging.isSupported = function () { return Promise.resolve(false); };" })
  );
}

async function openMap(page) {
  await stubFirebase(page);
  await page.goto("/soul-winning.html");
  await page.locator("#leadName").waitFor({ timeout: 20_000 });
  await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMap && window.__soulMapTest.soulMap.map, null, { timeout: 30_000 });
  await page.locator('.tab-btn[data-tab="map"]').click();
  await page.waitForFunction(() => window.__soulMapTest.soulMap.map.loaded(), null, { timeout: 45_000 });
  await page.waitForTimeout(600);
}

async function saveShot(page, name) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name), fullPage: true });
}

async function houseIds(page) {
  return page.evaluate(() => Object.keys((window.__LOADTEST_DB && window.__LOADTEST_DB.houses) || {}).sort());
}

async function clickMapAt(page, point) {
  const canvas = page.locator("#map canvas.maplibregl-canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box.x + point.x, box.y + point.y);
}

async function findStreetOnly(page) {
  return page.evaluate(() => {
    const map = window.__soulMapTest.soulMap.map;
    const canvas = map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const streetLayers = ["road-motorway", "road-major", "road-minor", "road-path", "road-label"].filter((id) => map.getLayer(id));
    const buildingLayers = ["building", "building-outline"].filter((id) => map.getLayer(id));
    const houseLayers = ["soul-houses-circle", "soul-prayer-badge", "soul-leads-circle"].filter((id) => map.getLayer(id));
    for (let y = 12; y < h - 12; y += 12) {
      for (let x = 12; x < w - 12; x += 12) {
        const streets = streetLayers.length ? map.queryRenderedFeatures([x, y], { layers: streetLayers }) : [];
        const named = streets.find((f) => {
          const p = f.properties || {};
          return p.name || p["name:en"] || p.ref;
        });
        if (!named) continue;
        const buildings = buildingLayers.length ? map.queryRenderedFeatures([x, y], { layers: buildingLayers }) : [];
        if (buildings.length) continue;
        const pins = houseLayers.length ? map.queryRenderedFeatures([x, y], { layers: houseLayers }) : [];
        if (pins.length) continue;
        return { point: { x, y }, feature: named, lngLat: map.unproject([x, y]) };
      }
    }
    return null;
  });
}

test.describe("soul winning houses and visits", () => {
  test("open house from building tap", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3370, 37.6865], zoom: 16.5 }));
    await page.waitForTimeout(1200);
    await page.locator("#map").scrollIntoViewIfNeeded();
    const hit = await page.evaluate(() => window.__soulMapTest.soulMap.findRendered("building"));
    expect(hit).toBeTruthy();
    const before = await houseIds(page);
    await clickMapAt(page, hit.point);
    await expect(page.locator(".soul-map-popup[data-kind='building']")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".soul-map-place-btn")).toHaveText("Open house here");
    expect(await houseIds(page)).toEqual(before);
    await page.locator(".soul-map-place-btn").click();
    await expect(page.locator("#houseSheet.open")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#houseSummary")).toBeVisible();
    await saveShot(page, "soul-house-sheet-summary.png");
  });

  test("tapping a street shows the street popup and does not create a house", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3370, 37.6865], zoom: 16 }));
    await page.waitForTimeout(1200);
    await page.locator("#map").scrollIntoViewIfNeeded();
    const hit = await findStreetOnly(page);
    expect(hit, "expected a rendered street that is not a building").toBeTruthy();
    const before = await houseIds(page);
    await clickMapAt(page, hit.point);
    await expect(page.locator(".soul-map-popup[data-kind='street']")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".soul-map-place-btn")).toHaveCount(0);
    await expect(page.locator("#houseSheet.open")).toHaveCount(0);
    expect(await houseIds(page)).toEqual(before);
    await page.locator(".maplibregl-popup-close-button").click();
    await expect(page.locator(".soul-map-popup[data-kind='street']")).toHaveCount(0);
    expect(await houseIds(page)).toEqual(before);
  });

  test("Open house here creates a house doc", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3370, 37.6865], zoom: 16.5 }));
    await page.waitForTimeout(1200);
    await page.locator("#map").scrollIntoViewIfNeeded();
    const hit = await page.evaluate(() => window.__soulMapTest.soulMap.findRendered("building"));
    expect(hit).toBeTruthy();
    const before = await houseIds(page);
    await clickMapAt(page, hit.point);
    await expect(page.locator(".soul-map-place-btn")).toHaveText("Open house here", { timeout: 10_000 });
    expect(await houseIds(page)).toEqual(before);
    await page.locator(".soul-map-place-btn").click();
    await expect(page.locator("#houseSheet.open")).toBeVisible({ timeout: 10_000 });
    const after = await houseIds(page);
    expect(after.length).toBe(before.length + 1);
    const created = after.find((id) => before.indexOf(id) === -1);
    expect(created).toBeTruthy();
    const doc = await page.evaluate((id) => window.__LOADTEST_DB.houses[id], created);
    expect(doc.lat).toBeTruthy();
    expect(doc.lng).toBeTruthy();
  });

  test("address edit saves and keeps the house coordinates", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
    await expect(page.locator("#houseSheet.open")).toBeVisible();
    await expect(page.locator("#houseAddressEdit")).toBeVisible();
    const before = await page.evaluate(() => {
      const h = window.__LOADTEST_DB.houses["LOADTEST-house-seed"];
      return { lat: h.lat, lng: h.lng, addressKey: h.addressKey };
    });
    await page.locator("#houseAddressEdit").fill("LOADTEST 200 Market St");
    await page.locator("#saveHouseAddressBtn").click();
    await expect(page.locator("#toast")).toContainText("Address saved", { timeout: 8_000 });
    await expect(page.locator("#houseSheet .house-sheet-head h3")).toContainText("LOADTEST 200 Market St");
    const after = await page.evaluate(() => window.__LOADTEST_DB.houses["LOADTEST-house-seed"]);
    expect(after.address).toBe("LOADTEST 200 Market St");
    expect(after.normalizedAddress).toBe("loadtest 200 market st");
    expect(after.lat).toBe(before.lat);
    expect(after.lng).toBe(before.lng);
    expect(after.addressKey).toBe(before.addressKey);
  });

  test("open house from pin drop", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.openHouseAt(37.6875, -97.3295, { address: "LOADTEST Pin Drop" }));
    await expect(page.locator("#houseSheet.open")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#houseSheet")).toContainText("LOADTEST Pin Drop");
  });

  test("open house from address search", async ({ page }) => {
    await stubFirebase(page);
    await page.route("https://photon.komoot.io/**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ features: [{ geometry: { coordinates: [-97.3301, 37.6872] } }] }),
      })
    );
    await page.route("https://nominatim.openstreetmap.org/**", (route) =>
      route.fulfill({ contentType: "application/json", body: "[]" })
    );
    await page.goto("/soul-winning.html");
    await page.locator("#leadName").waitFor({ timeout: 20_000 });
    await page.locator('.tab-btn[data-tab="map"]').click();
    await page.locator("#houseAddressSearch").fill("LOADTEST 100 Main St");
    await page.getByRole("button", { name: "Open house" }).click();
    await expect(page.locator("#houseSheet.open")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#houseSheet")).toContainText("LOADTEST 100 Main St");
  });

  test("log each outcome, summary updates, history shows", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
    await expect(page.locator("#houseSheet.open")).toBeVisible();
    await saveShot(page, "soul-house-log-visit-form.png");
    const outcomes = ["no_contact", "left_flyer", "talked_good", "talked_bad", "follow_up"];
    for (const outcome of outcomes) {
      await page.locator("#visitNotes").fill("LOADTEST note " + outcome);
      await page.locator('.outcome-btn[data-outcome="' + outcome + '"]').click();
      await expect(page.locator("#toast")).toContainText("Visit logged", { timeout: 8_000 });
    }
    await expect(page.locator("#houseBullet1")).toContainText("Follow up");
    await expect(page.locator("#houseHistory")).toBeVisible();
    await expect(page.locator("#houseHistory")).toContainText("LOADTEST note talked_good");
    await expect(page.locator(".house-visitors")).toContainText("LOADTEST Admin");
    await page.locator("#houseHistory").scrollIntoViewIfNeeded();
    await saveShot(page, "soul-house-history.png");
  });

  test("legacy lead is linked and lead docs stay", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.openHouseAt(37.6872, -97.3301, { address: "LOADTEST 100 Main St" }));
    await expect(page.locator("#houseSheet.open")).toBeVisible();
    const linked = await page.evaluate(() => {
      const houses = window.__LOADTEST_DB.houses;
      const match = Object.keys(houses).map((k) => houses[k]).find((h) => (h.legacyLeadIds || []).indexOf("LOADTEST-lead-1") !== -1);
      return { linked: !!match, leadStillThere: !!window.__LOADTEST_DB.leads["LOADTEST-lead-1"] };
    });
    expect(linked.linked).toBe(true);
    expect(linked.leadStillThere).toBe(true);
    await page.getByRole("button", { name: "Close" }).click();
    await page.locator('.tab-btn[data-tab="list"]').click();
    await expect(page.locator("#leadsList")).toContainText("LOADTEST Lead One");
  });

  test("manager backfill and assignment resync update house assignedUids", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => {
      const db = window.__LOADTEST_DB;
      db.houses["LOADTEST-house-legacy"] = {
        address: "LOADTEST Legacy House",
        normalizedAddress: "loadtest legacy house",
        addressKey: "LOADTEST-house-legacy",
        lat: 37.6875,
        lng: -97.3305,
        territoryIds: ["LOADTEST-area-1"],
        visitCount: 0,
        createdByUid: "qa-admin",
      };
    });
    await page.getByRole("button", { name: "Backfill house access" }).click();
    await expect(page.locator("#toast")).toContainText("Updated house access", { timeout: 8_000 });
    const filled = await page.evaluate(() => window.__LOADTEST_DB.houses["LOADTEST-house-legacy"].assignedUids);
    expect(filled).toEqual(["qa-admin"]);
    await page.getByRole("button", { name: "Backfill house access" }).click();
    await expect(page.locator("#toast")).toContainText("already up to date", { timeout: 8_000 });

    await page.evaluate(async () => {
      window.__LOADTEST_DB.territories["LOADTEST-area-1"].assignedUids = ["qa-admin", "LOADTEST-member"];
      window.territories = Object.keys(window.__LOADTEST_DB.territories).map((id) => Object.assign({ id }, window.__LOADTEST_DB.territories[id]));
      await window.resyncTerritoryHouseAccess("LOADTEST-area-1", ["qa-admin", "LOADTEST-member"]);
    });
    const resynced = await page.evaluate(() => window.__LOADTEST_DB.houses["LOADTEST-house-seed"].assignedUids);
    expect(resynced).toEqual(["qa-admin", "LOADTEST-member"]);
  });

  test("SM-11 delete and resnap resync house access, and retry surfaces failures", async ({ page }) => {
    await openMap(page);
    page.on("dialog", (dialog) => dialog.accept());
    await page.evaluate(async () => {
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].territoryIds = [];
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].assignedUids = [];
      window.territories = Object.keys(window.__LOADTEST_DB.territories).map((id) => Object.assign({ id }, window.__LOADTEST_DB.territories[id]));
      window.editingTerritoryId = "LOADTEST-area-1";
      await window.saveResnappedTerritory([
        { lat: 37.6905, lng: -97.3345 },
        { lat: 37.6905, lng: -97.3265 },
        { lat: 37.6840, lng: -97.3265 },
        { lat: 37.6840, lng: -97.3345 },
      ], { segments: [] });
    });
    const afterResnap = await page.evaluate(() => window.__LOADTEST_DB.houses["LOADTEST-house-seed"]);
    expect(afterResnap.territoryIds).toEqual(["LOADTEST-area-1"]);
    expect(afterResnap.assignedUids).toEqual(["qa-admin"]);
    const resnapWrites = await page.evaluate(() => (window.__LOADTEST_WRITES || []).filter((w) => w.collection === "soulWinningTerritories" && w.id === "LOADTEST-area-1"));
    expect(resnapWrites.length).toBeGreaterThan(0);
    for (const write of resnapWrites) {
      const nested = await page.evaluate((payload) => window.SoulStreets.firestoreValueHasNestedArray(payload), write.data);
      expect(nested).toBe(false);
    }
    await expect(page.locator("#toast")).not.toContainText("Could not update area");
    await expect(page.locator("#retryResyncBtn")).toBeHidden();

    await page.evaluate(() => {
      window.__LOADTEST_DB.people = {
        "LOADTEST-person-1": {
          firstName: "LOADTEST",
          territoryIds: ["LOADTEST-area-1"],
          assignedUids: ["qa-admin"],
          lat: 37.6880,
          lng: -97.3310,
        },
      };
      window.__LOADTEST_DB.decisions = {
        "LOADTEST-decision-1": {
          houseId: "LOADTEST-house-seed",
          personMetId: "LOADTEST-person-1",
          territoryIds: ["LOADTEST-area-1"],
          assignedUids: ["qa-admin"],
          type: "salvation",
        },
      };
    });
    await page.evaluate(async () => {
      window.territories = Object.keys(window.__LOADTEST_DB.territories).map((id) => Object.assign({ id }, window.__LOADTEST_DB.territories[id]));
      await window.deleteTerritory("LOADTEST-area-1");
    });
    const afterDelete = await page.evaluate(() => ({
      houseIds: window.__LOADTEST_DB.houses["LOADTEST-house-seed"].territoryIds,
      houseUids: window.__LOADTEST_DB.houses["LOADTEST-house-seed"].assignedUids,
      personIds: window.__LOADTEST_DB.people["LOADTEST-person-1"].territoryIds,
      decisionIds: window.__LOADTEST_DB.decisions["LOADTEST-decision-1"].territoryIds,
      decisionUids: window.__LOADTEST_DB.decisions["LOADTEST-decision-1"].assignedUids,
      areaGone: !window.__LOADTEST_DB.territories["LOADTEST-area-1"],
    }));
    expect(afterDelete.houseIds).toEqual([]);
    expect(afterDelete.houseUids).toEqual([]);
    expect(afterDelete.personIds).toEqual([]);
    expect(afterDelete.decisionIds).toEqual([]);
    expect(afterDelete.decisionUids).toEqual([]);
    expect(afterDelete.areaGone).toBe(true);
    const cleared = await page.evaluate(() => (window.__LOADTEST_WRITES || []).filter((w) =>
      Array.isArray(w.data.assignedUids) && w.data.assignedUids.length === 0 &&
      Array.isArray(w.data.territoryIds) && w.data.territoryIds.length === 0
    ).map((w) => w.collection + '/' + w.id));
    expect(cleared).toEqual(expect.arrayContaining([
      "soulWinningHouses/LOADTEST-house-seed",
      "soulWinningPeopleMet/LOADTEST-person-1",
      "soulWinningDecisions/LOADTEST-decision-1",
    ]));

    await page.evaluate(() => {
      window.__LOADTEST_DB.territories["LOADTEST-area-retry"] = {
        name: "LOADTEST Retry Area",
        points: [
          { lat: 37.6905, lng: -97.3345 },
          { lat: 37.6905, lng: -97.3265 },
          { lat: 37.6840, lng: -97.3265 },
          { lat: 37.6840, lng: -97.3345 },
        ],
        assignedUids: ["qa-admin"],
      };
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].territoryIds = [];
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].assignedUids = [];
      window.territories = Object.keys(window.__LOADTEST_DB.territories).map((id) => Object.assign({ id }, window.__LOADTEST_DB.territories[id]));
      window.__LOADTEST_FAIL_UPDATE = true;
    });
    await page.evaluate(async () => {
      try { await window.recomputeRecordsForTerritories(); } catch (e) { window.showResyncFailure(e.message); }
    });
    await expect(page.locator("#retryResyncBtn")).toBeVisible();
    await page.evaluate(() => { window.__LOADTEST_FAIL_UPDATE = false; });
    await page.getByRole("button", { name: "Retry house access resync" }).click();
    await expect(page.locator("#toast")).toContainText("House access resync finished", { timeout: 8_000 });
    await expect(page.locator("#retryResyncBtn")).toBeHidden();
  });

  test("shrinking an area keeps the house tag and a successful edit hides retry", async ({ page }) => {
    await openMap(page);
    await page.evaluate(async () => {
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].territoryIds = ["LOADTEST-area-1"];
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].assignedUids = ["qa-admin", "LOADTEST-keep"];
      window.territories = Object.keys(window.__LOADTEST_DB.territories).map((id) => Object.assign({ id }, window.__LOADTEST_DB.territories[id]));
      window.editingTerritoryId = "LOADTEST-area-1";
      await window.saveResnappedTerritory([
        { lat: 37.6860, lng: -97.3310 },
        { lat: 37.6860, lng: -97.3300 },
        { lat: 37.6850, lng: -97.3300 },
        { lat: 37.6850, lng: -97.3310 },
      ], { segments: [] });
    });
    const afterShrink = await page.evaluate(() => window.__LOADTEST_DB.houses["LOADTEST-house-seed"]);
    expect(afterShrink.territoryIds).toEqual(["LOADTEST-area-1"]);
    expect(afterShrink.assignedUids).toEqual(["qa-admin", "LOADTEST-keep"]);
    await expect(page.locator("#retryResyncBtn")).toBeHidden();
  });

  test("coverage heat map toggles, filters by time, and works in dark mode", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => {
      const db = window.__LOADTEST_DB;
      db.houses["LOADTEST-house-old"] = {
        address: "LOADTEST Old House", addressKey: "LOADTEST-house-old",
        lat: 37.6860, lng: -97.3290, territoryIds: ["LOADTEST-area-1"], assignedUids: ["qa-admin"],
        lastVisitAt: "2025-01-01T00:00:00Z", visitCount: 1,
      };
      db.houses["LOADTEST-house-never"] = {
        address: "LOADTEST Never House", addressKey: "LOADTEST-house-never",
        lat: 37.6855, lng: -97.3320, territoryIds: ["LOADTEST-area-1"], assignedUids: ["qa-admin"],
        visitCount: 0,
      };
      db.visits["LOADTEST-house-old"] = [{ id: "LOADTEST-visit-old", outcome: "left_flyer", createdAt: "2025-01-01T00:00:00Z" }];
      db.visits["LOADTEST-house-seed"] = [{ id: "LOADTEST-visit-1", outcome: "follow_up", createdAt: new Date().toISOString() }];
      window.houses = Object.keys(db.houses).map((id) => Object.assign({ id }, db.houses[id]));
      window.renderHousePins();
    });
    await page.locator("#coverageToggle").click();
    await expect(page.locator("#coveragePanel")).toBeVisible();
    await expect(page.locator("#coverageLegend")).toContainText("Green heat");
    await page.waitForFunction(() => {
      const map = window.__soulMapTest.soulMap.map;
      return map.getLayer("soul-coverage-heat") && map.getLayoutProperty("soul-coverage-heat", "visibility") === "visible";
    }, null, { timeout: 10_000 });
    const recent = await page.evaluate(() => window.coverageFeatures().filter((f) => f.properties.covered).map((f) => f.properties.id));
    expect(recent).toContain("LOADTEST-house-seed");
    expect(recent).not.toContain("LOADTEST-house-old");
    await page.locator('#coverageFilters button[data-days="all"]').click();
    const all = await page.evaluate(() => window.coverageFeatures().filter((f) => f.properties.covered).map((f) => f.properties.id));
    expect(all).toContain("LOADTEST-house-old");
    await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3305, 37.6870], zoom: 15 }));
    await saveShot(page, "soul-coverage-light.png");
    await page.locator("#mapStyleDark").click();
    await page.waitForFunction(() => window.__soulMapTest.soulMap.styleName === "dark");
    await page.waitForFunction(() => {
      const map = window.__soulMapTest.soulMap.map;
      return map.getLayer("soul-coverage-heat") && map.getLayoutProperty("soul-coverage-heat", "visibility") === "visible";
    }, null, { timeout: 10_000 });
    await page.waitForTimeout(800);
    await saveShot(page, "soul-coverage-dark.png");
    await page.locator("#mapStyleLight").click();
    await page.waitForFunction(() => window.__soulMapTest.soulMap.styleName === "light");
    await page.locator("#coveragePanel").scrollIntoViewIfNeeded();
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.locator("#coveragePanel").screenshot({ path: path.join(ARTIFACTS, "soul-coverage-legend.png") });
  });

  test("coverage loads visits in parallel and stays visible after a style switch", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => {
      const db = window.__LOADTEST_DB;
      window.__LOADTEST_VISIT_DELAY = 40;
      window.__LOADTEST_VISIT_MAX = 0;
      window.__LOADTEST_VISIT_GETS = 0;
      window.__LOADTEST_FAIL_VISIT_HOUSES = ["LOADTEST-house-fail"];
      for (let i = 0; i < 16; i++) {
        const id = "LOADTEST-house-par-" + i;
        db.houses[id] = {
          address: "LOADTEST Parallel " + i,
          addressKey: id,
          lat: 37.6860 + i * 0.0001,
          lng: -97.3300,
          territoryIds: ["LOADTEST-area-1"],
          assignedUids: ["qa-admin"],
          visitCount: 1,
        };
        db.visits[id] = [{ id: id + "-visit", outcome: "left_flyer", createdAt: new Date().toISOString() }];
      }
      db.houses["LOADTEST-house-fail"] = {
        address: "LOADTEST Fail House",
        addressKey: "LOADTEST-house-fail",
        lat: 37.6850,
        lng: -97.3310,
        territoryIds: ["LOADTEST-area-1"],
        assignedUids: ["qa-admin"],
        visitCount: 0,
      };
      window.houses = Object.keys(db.houses).map((id) => Object.assign({ id }, db.houses[id]));
      window.coverageVisits = {};
      window.coverageFailedIds = {};
      window.renderHousePins();
    });
    await page.locator("#coverageToggle").click();
    await expect(page.locator("#coverageStatus")).toContainText("Loading coverage");
    await page.waitForFunction(() => {
      const map = window.__soulMapTest.soulMap.map;
      return map.getLayer("soul-coverage-heat") && map.getLayoutProperty("soul-coverage-heat", "visibility") === "visible";
    }, null, { timeout: 15_000 });
    const stats = await page.evaluate(() => ({
      max: window.__LOADTEST_VISIT_MAX,
      gets: window.__LOADTEST_VISIT_GETS,
      appMax: window.__coverageLoadStats && window.__coverageLoadStats.maxInFlight,
      failed: window.__coverageLoadStats && window.__coverageLoadStats.failed,
      status: document.getElementById("coverageStatus").textContent,
      ids: window.coverageFeatures().map((f) => f.properties.id),
    }));
    expect(stats.max).toBeGreaterThan(1);
    expect(stats.max).toBeLessThanOrEqual(12);
    expect(stats.appMax).toBeGreaterThan(1);
    expect(stats.appMax).toBeLessThanOrEqual(12);
    expect(stats.failed).toBe(1);
    expect(stats.status).toContain("Skipped 1 house");
    expect(stats.ids).not.toContain("LOADTEST-house-fail");
    expect(stats.ids).toContain("LOADTEST-house-par-0");
    const getsBeforeSwitch = stats.gets;
    await page.locator("#mapStyleDark").click();
    await page.waitForFunction(() => {
      const map = window.__soulMapTest.soulMap.map;
      return window.__soulMapTest.soulMap.styleName === "dark" &&
        map.getLayer("soul-coverage-heat") &&
        map.getLayoutProperty("soul-coverage-heat", "visibility") === "visible";
    }, null, { timeout: 10_000 });
    const getsAfterSwitch = await page.evaluate(() => window.__LOADTEST_VISIT_GETS);
    expect(getsAfterSwitch).toBe(getsBeforeSwitch);
  });

  test("request research on a house with no area shows the area hint and does not write", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => {
      window.__LOADTEST_DB.houses["LOADTEST-house-no-area"] = {
        address: "LOADTEST No Area House",
        normalizedAddress: "loadtest no area house",
        addressKey: "LOADTEST-house-no-area",
        lat: 37.7000,
        lng: -97.3301,
        territoryIds: [],
        assignedUids: ["qa-admin"],
        visitCount: 0,
      };
      window.houses = Object.keys(window.__LOADTEST_DB.houses).map((id) => Object.assign({ id }, window.__LOADTEST_DB.houses[id]));
    });
    await page.evaluate(() => window.openHouseById("LOADTEST-house-no-area"));
    await expect(page.locator("#houseSheet.open")).toBeVisible();
    await expect(page.locator("#researchAreaHint")).toHaveText("Add this house to an area first: draw or edit an area around it, then try again.");
    await expect(page.locator("#requestResearchBtn")).toBeDisabled();
    await page.evaluate(() => window.requestHouseResearch());
    const writes = await page.evaluate(() => Object.keys(window.__LOADTEST_DB.research || {}).length);
    expect(writes).toBe(0);
    await expect(page.locator("#researchAreaHint")).toBeVisible();
  });

  test("non-admin leader opening an untagged house does not call notes and keeps the area hint", async ({ page }) => {
    const notesCalls = [];
    const consoleErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    await page.route("**/api/research/notes**", (route) => {
      notesCalls.push(route.request().url());
      return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Leaders only" }) });
    });
    await openMap(page);
    await page.evaluate(() => {
      window.currentProfile = Object.assign({}, window.currentProfile, { role: "leader", leaderOf: ["Soul Winning"] });
      window.__LOADTEST_DB.houses["LOADTEST-house-no-area"] = {
        address: "LOADTEST No Area House",
        addressKey: "LOADTEST-house-no-area",
        lat: 37.7000,
        lng: -97.3301,
        territoryIds: [],
        assignedUids: ["qa-admin"],
        visitCount: 0,
      };
      window.houses = Object.keys(window.__LOADTEST_DB.houses).map((id) => Object.assign({ id }, window.__LOADTEST_DB.houses[id]));
    });
    await page.evaluate(() => window.openHouseById("LOADTEST-house-no-area"));
    await expect(page.locator("#houseSheet.open")).toBeVisible();
    await expect(page.locator("#researchAreaHint")).toHaveText("Add this house to an area first: draw or edit an area around it, then try again.");
    await page.waitForTimeout(400);
    expect(notesCalls).toEqual([]);
    expect(consoleErrors.filter((text) => /403|notes/i.test(text))).toEqual([]);
  });

  test("re-snap save writes no nested arrays and still retags houses", async ({ page }) => {
    await openMap(page);
    await page.evaluate(async () => {
      window.__LOADTEST_WRITES = [];
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].territoryIds = [];
      window.__LOADTEST_DB.houses["LOADTEST-house-seed"].assignedUids = [];
      window.territories = Object.keys(window.__LOADTEST_DB.territories).map((id) => Object.assign({ id }, window.__LOADTEST_DB.territories[id]));
      window.editingTerritoryId = "LOADTEST-area-1";
      await window.saveResnappedTerritory([
        { lat: 37.6905, lng: -97.3345 },
        { lat: 37.6905, lng: -97.3265 },
        { lat: 37.6840, lng: -97.3265 },
        { lat: 37.6840, lng: -97.3345 },
      ], { segments: [] });
    });
    const result = await page.evaluate(() => {
      const writes = (window.__LOADTEST_WRITES || []).filter((w) => w.collection === "soulWinningTerritories");
      return {
        houseIds: window.__LOADTEST_DB.houses["LOADTEST-house-seed"].territoryIds,
        nested: writes.some((w) => window.SoulStreets.firestoreValueHasNestedArray(w.data)),
        corridor: window.__LOADTEST_DB.territories["LOADTEST-area-1"].corridorGeoJSON,
        points: window.__LOADTEST_DB.territories["LOADTEST-area-1"].points.length,
      };
    });
    expect(result.nested).toBe(false);
    expect(result.points).toBe(4);
    expect(result.houseIds).toEqual(["LOADTEST-area-1"]);
    expect(typeof result.corridor === "string" || result.corridor == null).toBeTruthy();
    const assigned = await page.evaluate(() => window.__LOADTEST_DB.houses["LOADTEST-house-seed"].assignedUids);
    expect(assigned).toEqual(["qa-admin"]);
  });

  test("drawing an area adds houses inside it and does not remove existing tags", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => {
      const db = window.__LOADTEST_DB;
      db.houses["LOADTEST-house-inside-empty"] = {
        address: "LOADTEST Inside Empty",
        addressKey: "LOADTEST-house-inside-empty",
        lat: 37.6872,
        lng: -97.3301,
        territoryIds: [],
        assignedUids: ["qa-admin"],
        visitCount: 0,
      };
      db.houses["LOADTEST-house-inside-keep"] = {
        address: "LOADTEST Inside Keep",
        addressKey: "LOADTEST-house-inside-keep",
        lat: 37.6880,
        lng: -97.3310,
        territoryIds: ["LOADTEST-area-keep"],
        assignedUids: ["qa-admin"],
        visitCount: 0,
      };
      db.houses["LOADTEST-house-capped"] = {
        address: "LOADTEST Capped",
        addressKey: "LOADTEST-house-capped",
        lat: 37.6868,
        lng: -97.3304,
        territoryIds: ["a", "b", "c", "d"],
        assignedUids: ["qa-admin"],
        visitCount: 0,
      };
      db.houses["LOADTEST-house-outside"] = {
        address: "LOADTEST Outside",
        addressKey: "LOADTEST-house-outside",
        lat: 37.7000,
        lng: -97.3301,
        territoryIds: [],
        assignedUids: ["qa-admin"],
        visitCount: 0,
      };
    });
    await page.evaluate(async () => {
      await window.retagHousesInsideTerritory("LOADTEST-area-1", window.__LOADTEST_DB.territories["LOADTEST-area-1"].points);
    });
    const after = await page.evaluate(() => ({
      empty: window.__LOADTEST_DB.houses["LOADTEST-house-inside-empty"].territoryIds,
      keep: window.__LOADTEST_DB.houses["LOADTEST-house-inside-keep"].territoryIds,
      capped: window.__LOADTEST_DB.houses["LOADTEST-house-capped"].territoryIds,
      outside: window.__LOADTEST_DB.houses["LOADTEST-house-outside"].territoryIds,
      seed: window.__LOADTEST_DB.houses["LOADTEST-house-seed"].territoryIds,
    }));
    expect(after.empty).toEqual(["LOADTEST-area-1"]);
    expect(after.keep).toEqual(["LOADTEST-area-keep", "LOADTEST-area-1"]);
    expect(after.capped).toEqual(["a", "b", "c", "d"]);
    expect(after.outside).toEqual([]);
    expect(after.seed).toEqual(["LOADTEST-area-1"]);
    await expect(page.locator("#toast")).toContainText("Added 2 houses to this area.");
  });

  test("leader can request research and see the empty notes state", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
    await expect(page.locator("#houseSheet.open")).toBeVisible();
    await expect(page.getByRole("button", { name: "Request research" })).toBeVisible();
    await page.locator("#requestResearchBtn").scrollIntoViewIfNeeded();
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "soul-research-request.png"), fullPage: false });
    await page.getByRole("button", { name: "Request research" }).click();
    await expect(page.locator("#researchStatus")).toHaveText("Research requested — waiting for the helper");
    await page.screenshot({ path: path.join(ARTIFACTS, "soul-research-status.png"), fullPage: false });
    await expect(page.locator("#researchNotes")).toHaveText("");
    await expect(page.locator("#houseResearch")).not.toContainText("Research is not enabled yet");
    const statusCount = await page.locator("#houseResearch").getByText("Research requested — waiting for the helper").count();
    expect(statusCount).toBe(1);
    await page.screenshot({ path: path.join(ARTIFACTS, "soul-research-empty.png"), fullPage: false });
    const saved = await page.evaluate(() => Object.values(window.__LOADTEST_DB.research || {})[0]);
    expect(saved.houseId).toBe("LOADTEST-house-seed");
    expect(saved.territoryIds).toEqual(["LOADTEST-area-1"]);
    expect(saved.status).toBe("queued");
  });

  test("house pins colored by outcome in light and dark", async ({ page }) => {
    await openMap(page);
    await page.evaluate(() => {
      window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3310, 37.6880], zoom: 15 });
    });
    await page.waitForFunction(() => {
      const map = window.__soulMapTest.soulMap.map;
      return map.queryRenderedFeatures({ layers: ["soul-houses-circle"] }).length > 0;
    }, null, { timeout: 15_000 });
    const color = await page.evaluate(() => {
      const feats = window.__soulMapTest.soulMap.map.queryRenderedFeatures({ layers: ["soul-houses-circle"] });
      return feats[0] && feats[0].properties && feats[0].properties.color;
    });
    expect(String(color).toLowerCase()).toBe("#e67e22");
    await saveShot(page, "soul-house-pins-light.png");
    await page.locator("#mapStyleDark").click();
    await page.waitForFunction(() => window.__soulMapTest.soulMap.styleName === "dark");
    await page.waitForTimeout(800);
    await saveShot(page, "soul-house-pins-dark.png");
  });
});
