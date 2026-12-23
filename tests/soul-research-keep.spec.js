// Keep-research UI with stubbed research APIs. LOADTEST data only.
const { test, expect } = require("@playwright/test");

const USER = {
  name: "LOADTEST Admin",
  email: "admin@example.invalid",
  approved: true,
  role: "admin",
  ministries: ["Whole Church"],
  leaderOf: ["Soul Winning"],
};

async function stubApp(page) {
  await page.addInitScript((seed) => { window.__LOADTEST_DB = seed; }, {
    users: { "qa-admin": USER },
    leads: {},
    territories: {
      "LOADTEST-area-1": {
        name: "LOADTEST Area North",
        status: "open",
        points: [{ lat: 37.69, lng: -97.33 }, { lat: 37.69, lng: -97.32 }, { lat: 37.68, lng: -97.32 }],
        assignedUids: ["qa-admin"],
        assignedPeople: [{ uid: "qa-admin", name: "LOADTEST Admin", responseStatus: "accepted" }],
      },
    },
    houses: {
      "LOADTEST-house-seed": {
        address: "LOADTEST Seed House",
        addressKey: "LOADTEST-house-seed",
        lat: 37.688,
        lng: -97.331,
        territoryIds: ["LOADTEST-area-1"],
        assignedUids: ["qa-admin"],
        lastOutcome: "talked_good",
        visitCount: 1,
      },
    },
    visits: {
      "LOADTEST-house-seed": [{ id: "LOADTEST-visit-1", outcome: "talked_good", notes: "LOADTEST talked", visitorUids: ["qa-admin"], createdAt: "2026-12-22T18:00:00Z" }],
    },
  });
  await page.route("**/firebase-app-compat.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };",
  }));
  await page.route("**/firebase-auth-compat.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `(function () {
      var user = { uid: 'qa-admin', email: 'admin@example.invalid', displayName: 'LOADTEST Admin', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } };
      function auth() { return { currentUser: user, onAuthStateChanged: function (cb) { setTimeout(function () { cb(user); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; }
      window.firebase = window.firebase || {};
      window.firebase.auth = auth;
    })();`,
  }));
  await page.route("**/firebase-firestore-compat.js", (route) => route.fulfill({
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
        if (name === 'visits' && houseId) {
          var out = {};
          (d.visits[houseId] || []).forEach(function (v) { out[v.id] = v; });
          return out;
        }
        return {};
      }
      function query(name, houseId) {
        var q = {
          where: function () { return q; },
          orderBy: function () { return q; },
          limit: function () { return q; },
          doc: function (id) { return docRef(name, id || 'LOADTEST-doc', houseId); },
          get: function () {
            var src = collectionMap(name, houseId);
            return Promise.resolve(snapList(Object.keys(src).map(function (k) { return snapDoc(k, src[k]); })));
          },
          onSnapshot: function (a, b) {
            var cb = typeof a === 'function' ? a : b;
            setTimeout(function () {
              var src = collectionMap(name, houseId);
              cb(snapList(Object.keys(src).map(function (k) { return snapDoc(k, src[k]); })));
            }, 0);
            return function () {};
          },
          add: function () { return Promise.resolve({ id: 'LOADTEST-new' }); }
        };
        return q;
      }
      function docRef(name, id, houseId) {
        return {
          id: id,
          get: function () { return Promise.resolve(snapDoc(id, collectionMap(name, houseId)[id] || null)); },
          set: function () { return Promise.resolve(); },
          update: function () { return Promise.resolve(); },
          delete: function () { return Promise.resolve(); },
          onSnapshot: function (cb) { setTimeout(function () { cb(snapDoc(id, collectionMap(name, houseId)[id] || null)); }, 0); return function () {}; },
          collection: function (sub) { return query(sub, id); }
        };
      }
      function firestore() {
        return { collection: function (n) { return query(n); }, batch: function () { return { set: function () {}, update: function () {}, delete: function () {}, commit: function () { return Promise.resolve(); } }; }, settings: function () {} };
      }
      firestore.FieldValue = { serverTimestamp: function () { return new Date().toISOString(); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };
      window.firebase = window.firebase || {};
      window.firebase.firestore = firestore;
    })();`,
  }));
  await page.route("**/firebase-storage-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return {}; } }; };" }));
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.messaging = function () { return { onMessage: function () {} }; }; window.firebase.messaging.isSupported = function () { return Promise.resolve(false); };" }));
}

test("visitor can ask to keep research and a leader can keep or let it go", async ({ page }) => {
  const calls = [];
  await stubApp(page);
  await page.route("**/api/research/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    calls.push(req.method() + " " + url.pathname);
    if (url.pathname === "/api/research/keep-due") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [{ kind: "prompt", id: "LOADTEST-note", noteId: "LOADTEST-note", text: "Keep this research or let it go?" }] }) });
    }
    if (url.pathname === "/api/research/notes") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ notes: [{ id: "LOADTEST-note", summary: "LOADTEST public listing" }] }) });
    }
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await page.goto("/soul-winning.html");
  await page.locator("#researchKeepInbox").waitFor({ timeout: 20_000 });
  await expect(page.locator("#researchKeepInbox")).toBeVisible();
  await expect(page.getByText("Keep this research or let it go?", { exact: true })).toBeVisible();
  await expect(page.locator("#researchKeepBadge")).toHaveText("1");
  await page.locator('.tab-btn[data-tab="map"]').click();
  await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMap && window.__soulMapTest.soulMap.map, null, { timeout: 30_000 });
  await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
  await expect(page.getByRole("button", { name: "Keep research" })).toBeVisible();
  await page.getByRole("button", { name: "Keep research" }).click({ force: true });
  await expect(page.locator("#toast")).toContainText(/Keep request|Could not ask/, { timeout: 10_000 });
  await expect.poll(() => calls.join(" | "), { timeout: 10_000 }).toContain("/keep-request");
  await page.locator("#houseSheet").getByRole("button", { name: "Close" }).click();
  await page.locator("#researchKeepInbox").getByRole("button", { name: "Keep", exact: true }).click();
  await expect.poll(() => calls.some((call) => call === "POST /api/research/notes/LOADTEST-note/keep")).toBeTruthy();
  await page.locator("#researchKeepInbox").getByRole("button", { name: "Let it go" }).click();
  await expect.poll(() => calls.some((call) => call.indexOf("/let-go") !== -1)).toBeTruthy();
});

test("research notes show http sources, expiry, and keep state", async ({ page }) => {
  await stubApp(page);
  await page.route("**/api/research/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/research/keep-due") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [] }) });
    }
    if (url.pathname === "/api/research/notes") {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          notes: [{
            id: "LOADTEST-note",
            summary: "LOADTEST public listing",
            expires_at: "2027-01-22T18:00:00.000Z",
            keep_state: "pending",
            sources: [
              { url: "https://example.com/listing", title: "Public listing" },
              { url: "javascript:alert(1)", title: "Bad script" },
              { url: "data:text/html,hi", title: "Bad data" },
              { url: "mailto:leader@example.com", title: "Bad mail" },
              { url: "/relative/path", title: "Bad relative" },
              { url: "https://example.com/untitled", title: "" },
            ],
          }],
        }),
      });
    }
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await page.goto("/soul-winning.html");
  await page.locator('.tab-btn[data-tab="map"]').click();
  await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMap && window.__soulMapTest.soulMap.map, null, { timeout: 30_000 });
  await page.evaluate(() => window.openHouseById("LOADTEST-house-seed"));
  const notes = page.locator("#researchNotes");
  await expect(notes).toContainText("LOADTEST public listing");
  await expect(notes).toContainText("Expires Jan 22, 2027");
  await expect(notes).toContainText("Keep requested — waiting on area leader");
  const links = notes.locator("a");
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAttribute("href", "https://example.com/listing");
  await expect(links.nth(0)).toHaveAttribute("target", "_blank");
  await expect(links.nth(0)).toHaveAttribute("rel", "noopener noreferrer");
  await expect(links.nth(0)).toHaveText("Public listing");
  await expect(links.nth(1)).toHaveText("example.com");
  await expect(notes.getByText("Bad script")).toHaveCount(0);
});
