// Soul winning teams. LOADTEST fixtures only.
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

async function stubFirebase(page) {
  await page.addInitScript((seed) => { window.__LOADTEST_DB = seed; }, {
    users: { "qa-admin": ADMIN, "LOADTEST-member": MEMBER },
    leads: {}, territories: TERRITORIES, houses: {}, visits: {},
    people: {}, decisions: {}, outings: {}, teams: {}, assignments: {}, uid: "qa-admin",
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
        function collectionMap(name) {
          var d = db();
          if (name === 'users') return d.users;
          if (name === 'soulWinningLeads') return d.leads;
          if (name === 'soulWinningTerritories') return d.territories;
          if (name === 'soulWinningHouses') return d.houses;
          if (name === 'soulWinningPeopleMet') return d.people;
          if (name === 'soulWinningDecisions') return d.decisions;
          if (name === 'soulWinningOutings') return d.outings;
          if (name === 'soulWinningTeams') { d.teams = d.teams || {}; return d.teams; }
          if (name === 'soulWinningAssignments') { d.assignments = d.assignments || {}; return d.assignments; }
          if (name === 'soulWinningResearchRequests') { d.research = d.research || {}; return d.research; }
          return {};
        }
        function notify() { (window.__LOADTEST_LISTENERS || []).forEach(function (fn) { fn(); }); }
        function query(name, filters) {
          filters = filters || [];
          var q = {
            where: function (f, op, v) { return query(name, filters.concat([[f, op, v]])); },
            orderBy: function () { return q; }, limit: function () { return q; },
            doc: function (id) { if (!id) id = 'LOADTEST-' + Math.random().toString(16).slice(2); return docRef(name, id); },
            get: function () { return Promise.resolve(listSnap()); },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              var fire = function () { cb(listSnap()); };
              setTimeout(fire, 0);
              window.__LOADTEST_LISTENERS = window.__LOADTEST_LISTENERS || [];
              window.__LOADTEST_LISTENERS.push(fire);
              return function () {};
            },
            add: function (data) {
              var id = 'LOADTEST-' + name + '-' + Math.random().toString(16).slice(2);
              return q.doc(id).set(data).then(function () { return { id: id }; });
            }
          };
          function listSnap() {
            var src = collectionMap(name);
            var docs = Object.keys(src).map(function (k) { return snapDoc(k, src[k]); });
            filters.forEach(function (f) {
              if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; });
              if (f[1] === 'array-contains') docs = docs.filter(function (d) { return (d.data()[f[0]] || []).indexOf(f[2]) !== -1; });
            });
            return snapList(docs);
          }
          return q;
        }
        function docRef(name, id) {
          return {
            id: id,
            get: function () { return Promise.resolve(snapDoc(id, collectionMap(name)[id] || null)); },
            set: function (data) { collectionMap(name)[id] = data; notify(); return Promise.resolve(); },
            update: function (data) {
              var src = collectionMap(name);
              if (src[id]) Object.assign(src[id], data);
              notify();
              return Promise.resolve();
            },
            delete: function () { delete collectionMap(name)[id]; notify(); return Promise.resolve(); },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              setTimeout(function () { cb(snapDoc(id, collectionMap(name)[id] || null)); }, 0);
              return function () {};
            },
            collection: function (sub) { return query(sub); }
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
                delete: function (ref) { ops.push(function () { return ref.delete(); }); },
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
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `(function () {
        var user = { uid: 'qa-admin', email: 'admin@example.invalid', displayName: 'LOADTEST Admin', getIdToken: function () { return Promise.resolve('stub'); } };
        window.firebase = window.firebase || {};
        window.firebase.auth = function () { return { currentUser: user, onAuthStateChanged: function (cb) { setTimeout(function () { cb(user); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; };
      })();`,
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase.storage = function () { return { ref: function () { return {}; } }; };" }));
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase.messaging = function () { return {}; }; window.firebase.messaging.isSupported = function () { return Promise.resolve(false); };" }));
}

async function saveShot(page, name) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name), fullPage: false });
}

test("manager can create a team and show its chip on an area", async ({ page }) => {
  await stubFirebase(page);
  await page.goto("/soul-winning.html");
  await page.locator("#leadName").waitFor({ timeout: 20_000 });
  await page.locator('.tab-btn[data-tab="teams"]').click();
  await expect(page.locator("#teamsList")).toBeVisible();
  await saveShot(page, "soul-teams-list.png");
  await page.getByRole("button", { name: "New team" }).click();
  await expect(page.locator("#teamEditor")).toBeVisible();
  await page.locator("#teamName").fill("LOADTEST North team");
  await page.locator("#teamLeader").selectOption("qa-admin");
  await page.locator("#teamArea").selectOption("LOADTEST-area-1");
  await page.locator('.team-member[value="LOADTEST-member"]').check();
  await saveShot(page, "soul-team-editor.png");
  await page.getByRole("button", { name: "Save team" }).click();
  await expect(page.locator("#teamsList")).toContainText("LOADTEST North team");
  await page.locator("#teamsList").scrollIntoViewIfNeeded();
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.locator("#teamsList").screenshot({ path: path.join(ARTIFACTS, "soul-teams-list.png") });
  await page.getByRole("button", { name: "Assign team to area" }).click();
  await expect(page.locator("#toast")).toContainText("Added", { timeout: 8_000 });
  const area = await page.evaluate(() => window.__LOADTEST_DB.territories["LOADTEST-area-1"]);
  expect(area.assignedUids).toEqual(expect.arrayContaining(["qa-admin", "LOADTEST-member"]));
  expect(area.assignedUids).toContain("qa-admin");
  await page.locator('.tab-btn[data-tab="map"]').click();
  await expect(page.locator("#territoriesList")).toContainText("LOADTEST North team");
  await page.locator("#territoriesList").scrollIntoViewIfNeeded();
  await saveShot(page, "soul-team-chip.png");
});
