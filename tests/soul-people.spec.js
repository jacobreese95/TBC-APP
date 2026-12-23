// People met, prayer flags, and decisions (Phase 4). LOADTEST fixtures only.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const ARTIFACTS = "/opt/cursor/artifacts";
const ADMIN = {
  name: "LOADTEST Admin", email: "admin@example.invalid", approved: true, role: "admin",
  leaderOf: ["Soul Winning"], ministries: ["Whole Church"],
};
const MEMBER = {
  name: "LOADTEST Member", email: "member@example.invalid", approved: true, role: "member",
  leaderOf: [], ministries: ["Whole Church"],
};
const TERRITORIES = {
  "LOADTEST-area-1": {
    name: "LOADTEST Area North", status: "open",
    points: [
      { lat: 37.6905, lng: -97.3345 }, { lat: 37.6905, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3265 }, { lat: 37.6840, lng: -97.3345 },
    ],
    assignedPeople: [{ uid: "qa-admin", name: "LOADTEST Admin", responseStatus: "accepted" }],
    assignedUids: ["qa-admin"],
  },
};
const HOUSES = {
  "LOADTEST-house-seed": {
    address: "LOADTEST Seed House", normalizedAddress: "loadtest seed house", addressKey: "LOADTEST-house-seed",
    lat: 37.6880, lng: -97.3310, territoryIds: ["LOADTEST-area-1"], assignedUids: ["qa-admin"],
    lastOutcome: "follow_up", lastVisitorNames: ["LOADTEST Admin"],
    summaryBullets: ["Follow up · LOADTEST Admin", "LOADTEST come back Saturday"],
    visitCount: 1, legacyLeadIds: [], prayerRequest: false,
  },
};

async function stubFirebase(page, userId, users) {
  await page.addInitScript((seed) => { window.__LOADTEST_DB = seed; }, {
    users, leads: {}, territories: TERRITORIES, houses: HOUSES, visits: { "LOADTEST-house-seed": [] },
    people: {}, decisions: {}, uid: userId,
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
        function collectionMap(name, houseId) {
          var d = db();
          if (name === 'users') return d.users;
          if (name === 'soulWinningLeads') return d.leads;
          if (name === 'soulWinningTerritories') return d.territories;
          if (name === 'soulWinningHouses' && !houseId) return d.houses;
          if (name === 'soulWinningPeopleMet') return d.people;
          if (name === 'soulWinningDecisions') return d.decisions;
          if (name === 'visits' && houseId) {
            d.visits[houseId] = d.visits[houseId] || [];
            var out = {};
            d.visits[houseId].forEach(function (v) { out[v.id] = v; });
            return out;
          }
          return {};
        }
        function notify(name) { (window.__LOADTEST_LISTENERS || []).forEach(function (fn) { fn(name); }); }
        function query(name, filters, houseId) {
          filters = filters || [];
          var q = {
            where: function (f, op, v) { return query(name, filters.concat([[f, op, v]]), houseId); },
            orderBy: function () { return q; }, limit: function () { return q; },
            doc: function (id) { if (!id) id = 'LOADTEST-' + Math.random().toString(16).slice(2); return docRef(name, id, houseId); },
            get: function () { return Promise.resolve(listSnap()); },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              var fire = function () { cb(listSnap()); };
              setTimeout(fire, 0);
              window.__LOADTEST_LISTENERS = window.__LOADTEST_LISTENERS || [];
              window.__LOADTEST_LISTENERS.push(function (changed) { if (changed === name || changed === 'visits') fire(); });
              return function () {};
            },
            add: function (data) {
              var id = 'LOADTEST-' + name + '-' + Math.random().toString(16).slice(2);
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
            get: function () { return Promise.resolve(snapDoc(id, collectionMap(name, houseId)[id] || null)); },
            set: function (data) {
              var d = db();
              if (name === 'soulWinningHouses') d.houses[id] = Object.assign({ addressKey: id }, data);
              if (name === 'soulWinningPeopleMet') d.people[id] = data;
              if (name === 'soulWinningDecisions') d.decisions[id] = data;
              if (name === 'visits') {
                d.visits[houseId] = d.visits[houseId] || [];
                d.visits[houseId].push(Object.assign({ id: id }, data));
              }
              notify(name);
              return Promise.resolve();
            },
            update: function (data) {
              var src = collectionMap(name, houseId);
              if (src[id]) Object.assign(src[id], data);
              notify(name);
              return Promise.resolve();
            },
            delete: function () { return Promise.resolve(); },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              setTimeout(function () { cb(snapDoc(id, collectionMap(name, houseId)[id] || null)); }, 0);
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
        firestore.FieldValue = { serverTimestamp: function () { return new Date().toISOString(); } };
        window.firebase = window.firebase || {};
        window.firebase.firestore = firestore;
      })();`,
    })
  );
  const profile = users[userId];
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `(function () {
        var user = { uid: ${JSON.stringify(userId)}, email: ${JSON.stringify(profile.email)}, displayName: ${JSON.stringify(profile.name)}, getIdToken: function () { return Promise.resolve('stub'); } };
        window.firebase = window.firebase || {};
        window.firebase.auth = function () { return { currentUser: user, onAuthStateChanged: function (cb) { setTimeout(function () { cb(user); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; };
      })();`,
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase.storage = function () { return { ref: function () { return {}; } }; };" }));
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase.messaging = function () { return {}; }; window.firebase.messaging.isSupported = function () { return Promise.resolve(false); };" }));
}

async function openMap(page, userId, users) {
  await stubFirebase(page, userId, users);
  await page.goto("/soul-winning.html");
  await page.locator("#leadName").waitFor({ timeout: 20_000 });
  await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMap && window.__soulMapTest.soulMap.map, null, { timeout: 30_000 });
  await page.locator('.tab-btn[data-tab="map"]').click();
  await page.waitForFunction(() => window.__soulMapTest.soulMap.map.loaded(), null, { timeout: 45_000 });
}

async function saveShot(page, name) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name), fullPage: true });
}

test.describe("soul winning people, prayer, and decisions", () => {
  test("add person from house and show them on the house sheet", async ({ page }) => {
    await openMap(page, "qa-admin", { "qa-admin": ADMIN });
    await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
    await expect(page.locator("#houseSheet.open")).toBeVisible();
    const decisionRow = page.locator("label.check-row").filter({ hasText: "Log a decision with a good conversation" });
    await decisionRow.scrollIntoViewIfNeeded();
    const rowBox = await decisionRow.boundingBox();
    expect(rowBox && rowBox.height).toBeGreaterThanOrEqual(44);
    await expect(decisionRow).toHaveCSS("font-size", "16px");
    await saveShot(page, "soul-ui-visit-form.png");
    await page.locator("#personFirstName").fill("LOADTEST");
    await page.locator("#personLastName").fill("Ann");
    await page.locator("#personNotes").fill("LOADTEST met at the door");
    await page.getByRole("button", { name: "Save person met" }).click();
    await expect(page.locator("#houseSheet.open")).toContainText("LOADTEST Ann", { timeout: 8_000 });
    await expect(page.locator("#personSheet.open")).toHaveCount(0);
    await expect(page.locator("#personBackBtn")).toBeVisible();
    const toastBox = await page.locator("#toast").boundingBox();
    const viewport = page.viewportSize();
    expect(toastBox && viewport && toastBox.y + toastBox.height).toBeGreaterThan(viewport.height - 80);
    await saveShot(page, "soul-ui-toast.png");
    await expect(page.locator(".visit-mentions").first()).toHaveCSS("font-size", "16px");
    await saveShot(page, "soul-person-card.png");
    await page.locator("#personBackBtn").click();
    await expect(page.locator("#housePeople")).toContainText("LOADTEST Ann");
    await page.locator("#housePeople").scrollIntoViewIfNeeded();
    await saveShot(page, "soul-house-linked-people.png");
  });

  test("add a person met on the street and search the list", async ({ page }) => {
    await openMap(page, "qa-admin", { "qa-admin": ADMIN });
    await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3310, 37.6880], zoom: 16 }));
    await page.getByRole("button", { name: "Met someone here" }).click();
    await page.locator("#personFirstName").fill("LOADTEST");
    await page.locator("#personLastName").fill("Street");
    await page.locator("#personAgeGroup").selectOption("teen");
    await page.getByRole("button", { name: "Save person met" }).click();
    await expect(page.locator("#houseSheet.open")).toContainText("LOADTEST Street", { timeout: 8_000 });
    await expect(page.locator("#houseSheet")).toContainText("Met on the street");
    await page.locator("#houseSheet").getByRole("button", { name: "Close" }).click();
    await page.locator('.tab-btn[data-tab="people"]').click();
    await page.locator("#peopleSearch").fill("Street");
    await expect(page.locator("#peopleList")).toContainText("LOADTEST Street");
    await expect(page.locator("#peopleList .age-pill")).toHaveText("teen");
    await expect(page.locator("#peopleList")).toBeVisible();
    await saveShot(page, "soul-people-list.png");
  });

  test("prayer flag, prayer list, and prayer pins", async ({ page }) => {
    await openMap(page, "qa-admin", { "qa-admin": ADMIN });
    await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
    await page.locator("#prayerText").fill("LOADTEST pray for this home");
    await page.locator("#prayerActive").check();
    await page.getByRole("button", { name: "Save prayer request" }).click();
    await expect(page.locator("#toast")).toContainText("Prayer request saved", { timeout: 8_000 });
    await page.getByRole("button", { name: "Close" }).click();
    await page.locator("#filterPrayer").click();
    await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3310, 37.6880], zoom: 16 }));
    await page.waitForFunction(() => window.__soulMapTest.soulMap.map.queryRenderedFeatures({ layers: ["soul-prayer-badge"] }).length > 0, null, { timeout: 15_000 });
    await saveShot(page, "soul-prayer-list.png");
  });

  test("log salvation from a good conversation and show the badge", async ({ page }) => {
    await openMap(page, "qa-admin", { "qa-admin": ADMIN });
    await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
    await page.locator("#logDecisionCheck").check();
    await page.locator("#decisionType").selectOption("salvation");
    await page.locator("#visitNotes").fill("LOADTEST prayed to receive Christ");
    await page.locator('.outcome-btn[data-outcome="talked_good"]').click();
    await expect(page.locator("#toast")).toContainText("Visit logged", { timeout: 8_000 });
    await expect(page.locator("#houseDecisions")).toContainText("Salvation");
    await page.locator("#houseDecisions").scrollIntoViewIfNeeded();
    await saveShot(page, "soul-decision-log.png");
    const saved = await page.evaluate(() => {
      const decisions = window.__LOADTEST_DB.decisions;
      const visits = window.__LOADTEST_DB.visits["LOADTEST-house-seed"] || [];
      return { decisionCount: Object.keys(decisions).length, linked: visits.some((v) => !!v.decision) };
    });
    expect(saved.decisionCount).toBe(1);
    expect(saved.linked).toBe(true);
  });

  test("member denied for an unassigned area", async ({ page }) => {
    await openMap(page, "qa-member", { "qa-member": MEMBER });
    await page.evaluate(() => window.__soulMapTest.soulMap.map.jumpTo({ center: [-97.3310, 37.6880], zoom: 16 }));
    await page.getByRole("button", { name: "Met someone here" }).click();
    await page.locator("#personFirstName").fill("LOADTEST");
    await page.getByRole("button", { name: "Save person met" }).click();
    await expect(page.locator("#toast")).toContainText("not in an area assigned to you", { timeout: 8_000 });
    const count = await page.evaluate(() => Object.keys(window.__LOADTEST_DB.people).length);
    expect(count).toBe(0);
  });
});
