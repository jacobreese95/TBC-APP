// Soul winning outings and outing chat (Phase 6). LOADTEST fixtures only.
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
const OUTSIDER = {
  name: "LOADTEST Outsider", email: "outsider@example.invalid", approved: true, role: "member",
  leaderOf: [], ministries: ["Whole Church"],
};
const TERRITORIES = {
  "LOADTEST-area-1": {
    name: "LOADTEST Area North", status: "open",
    points: [
      { lat: 37.6905, lng: -97.3345 }, { lat: 37.6905, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3265 }, { lat: 37.6840, lng: -97.3345 },
    ],
    assignedPeople: [{ uid: "LOADTEST-member", name: "LOADTEST Member", responseStatus: "accepted" }],
    assignedUids: ["LOADTEST-member"],
  },
};

async function stubFirebase(page, userId, users) {
  await page.addInitScript((seed) => { window.__LOADTEST_DB = seed; }, {
    users, leads: {}, territories: TERRITORIES, houses: {}, visits: {},
    people: {}, decisions: {}, outings: {}, chats: {}, uid: userId,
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
        function chatBucket(outingId, sub) {
          var d = db();
          d.chats[outingId] = d.chats[outingId] || { messages: {}, reads: {} };
          return d.chats[outingId][sub] || {};
        }
        function collectionMap(name, parentId) {
          var d = db();
          if (name === 'users') return d.users;
          if (name === 'soulWinningLeads') return d.leads;
          if (name === 'soulWinningTerritories') return d.territories;
          if (name === 'soulWinningHouses') return d.houses;
          if (name === 'soulWinningPeopleMet') return d.people;
          if (name === 'soulWinningDecisions') return d.decisions;
          if (name === 'soulWinningOutings') return d.outings;
          if (name === 'messages' && parentId) return chatBucket(parentId, 'messages');
          if (name === 'reads' && parentId) return chatBucket(parentId, 'reads');
          return {};
        }
        function notify(name) { (window.__LOADTEST_LISTENERS || []).forEach(function (fn) { fn(name); }); }
        // Message listeners should refresh when a chat message changes, not when a read receipt is written.
        function query(name, filters, parentId) {
          filters = filters || [];
          var q = {
            where: function (f, op, v) { return query(name, filters.concat([[f, op, v]]), parentId); },
            orderBy: function () { return q; }, limit: function () { return q; },
            doc: function (id) { if (!id) id = 'LOADTEST-' + Math.random().toString(16).slice(2); return docRef(name, id, parentId); },
            get: function () { return Promise.resolve(listSnap()); },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              var fire = function () { cb(listSnap()); };
              setTimeout(fire, 0);
              window.__LOADTEST_LISTENERS = window.__LOADTEST_LISTENERS || [];
              window.__LOADTEST_LISTENERS.push(function (changed) { if (!changed || changed === name) fire(); });
              return function () {};
            },
            add: function (data) {
              var id = 'LOADTEST-' + name + '-' + Math.random().toString(16).slice(2);
              return q.doc(id).set(data).then(function () { return { id: id }; });
            }
          };
          function listSnap() {
            var src = collectionMap(name, parentId);
            var docs = Object.keys(src).map(function (k) { return snapDoc(k, src[k]); });
            filters.forEach(function (f) {
              if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; });
              if (f[1] === 'array-contains') docs = docs.filter(function (d) { return (d.data()[f[0]] || []).indexOf(f[2]) !== -1; });
            });
            return snapList(docs);
          }
          return q;
        }
        function docRef(name, id, parentId) {
          return {
            id: id,
            get: function () { return Promise.resolve(snapDoc(id, collectionMap(name, parentId)[id] || null)); },
            set: function (data) {
              collectionMap(name, parentId)[id] = data;
              notify(name);
              return Promise.resolve();
            },
            update: function (data) {
              var src = collectionMap(name, parentId);
              if (src[id]) Object.assign(src[id], data);
              notify(name);
              return Promise.resolve();
            },
            delete: function () {
              delete collectionMap(name, parentId)[id];
              notify(name);
              return Promise.resolve();
            },
            onSnapshot: function (a, b) {
              var cb = typeof a === 'function' ? a : b;
              setTimeout(function () { cb(snapDoc(id, collectionMap(name, parentId)[id] || null)); }, 0);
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

async function openApp(page, userId, users) {
  await stubFirebase(page, userId, users);
  await page.goto("/soul-winning.html");
  await page.locator("#leadName").waitFor({ timeout: 20_000 });
}

async function saveShot(page, name) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, name), fullPage: true });
}

test.describe("soul winning outings and chat", () => {
  test("leader starts an outing with the area members", async ({ page }) => {
    await openApp(page, "qa-admin", { "qa-admin": ADMIN, "LOADTEST-member": MEMBER });
    await page.locator('.tab-btn[data-tab="map"]').click();
    await page.getByRole("button", { name: "Start outing" }).click();
    await expect(page.locator("#outingTitle")).toBeVisible();
    await page.locator("#outingMeetingLabel").fill("LOADTEST church lot");
    await page.getByRole("button", { name: "Save outing" }).click();
    await expect(page.locator("#outingDetail")).toContainText("LOADTEST Member");
    const saved = await page.evaluate(() => {
      const ids = Object.keys(window.__LOADTEST_DB.outings);
      return window.__LOADTEST_DB.outings[ids[0]];
    });
    expect(saved.memberUids).toEqual(["LOADTEST-member"]);
    expect(saved.leaderUids).toEqual(["qa-admin"]);
    expect(saved.meetingPoint.label).toBe("LOADTEST church lot");
    await saveShot(page, "soul-outing-detail.png");
  });

  test("member sees the outing, meeting point, and chat", async ({ page }) => {
    await openApp(page, "LOADTEST-member", { "LOADTEST-member": MEMBER, "qa-admin": ADMIN });
    await page.evaluate(() => {
      window.__LOADTEST_DB.outings["LOADTEST-outing-1"] = {
        territoryIds: ["LOADTEST-area-1"],
        title: "LOADTEST Saturday outing",
        startAt: "2026-12-26T15:00:00Z",
        meetingPoint: { label: "LOADTEST church lot", lat: 37.6872, lng: -97.3301 },
        leaderUids: ["qa-admin"],
        memberUids: ["LOADTEST-member"],
        createdByUid: "qa-admin",
        status: "planned",
      };
      window.__LOADTEST_DB.chats["LOADTEST-outing-1"] = {
        messages: {
          "LOADTEST-msg-1": { senderId: "qa-admin", senderName: "LOADTEST Admin", text: "LOADTEST meet at the lot", clientId: "LOADTEST-msg-1", createdAt: "2026-12-23T15:00:00Z" },
        },
        reads: {},
      };
      (window.__LOADTEST_LISTENERS || []).forEach(function (fn) { fn(); });
    });
    await page.locator('.tab-btn[data-tab="outings"]').click();
    await expect(page.locator("#outingsList")).toContainText("LOADTEST Saturday outing");
    await saveShot(page, "soul-outings-list.png");
    await page.getByRole("button", { name: /LOADTEST Saturday outing/ }).click();
    await expect(page.locator("#outingDetail")).toContainText("LOADTEST church lot");
    await expect(page.locator("#outingDetail")).not.toContainText(/:\d\d:\d\d/);
    await expect(page.locator("#outingDetail")).toContainText(/[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M/);
    await page.getByRole("button", { name: "Show meeting point on map" }).click();
    await page.waitForFunction(() => window.__soulMapTest && window.__soulMapTest.soulMap && window.__soulMapTest.soulMap.map.getLayer("soul-meeting-pin"), null, { timeout: 20_000 });
    await page.locator('.tab-btn[data-tab="outings"]').click();
    await page.getByRole("button", { name: "Open chat" }).click();
    await expect(page.locator("#outingChatMessages")).toContainText("LOADTEST meet at the lot");
    await page.locator("#outingChatInput").fill("LOADTEST on my way");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("#outingChatMessages")).toContainText("LOADTEST on my way");
    await page.locator("#outingChatPanel").scrollIntoViewIfNeeded();
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "soul-outing-chat.png"), fullPage: false });
    const headerOverlap = await page.evaluate(() => {
      const header = document.querySelector("header");
      const card = document.querySelector("#outingDetail .card");
      if (!header || !card) return null;
      const h = header.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      return { headerBottom: h.bottom, cardTop: c.top, overlap: c.top < h.bottom - 1 && c.bottom > h.top };
    });
    expect(headerOverlap && headerOverlap.overlap).toBe(false);
    await page.locator("#outingChatMessages").getByRole("button", { name: "Unsend" }).click();
    await expect(page.locator("#outingChatMessages")).not.toContainText("LOADTEST on my way");
  });

  test("member outside the outing does not see it", async ({ page }) => {
    await openApp(page, "LOADTEST-outsider", { "LOADTEST-outsider": OUTSIDER });
    await page.evaluate(() => {
      window.__LOADTEST_DB.outings["LOADTEST-outing-1"] = {
        title: "LOADTEST Saturday outing",
        memberUids: ["LOADTEST-member"],
        leaderUids: ["qa-admin"],
        status: "planned",
        startAt: "2026-12-26T15:00:00Z",
      };
      (window.__LOADTEST_LISTENERS || []).forEach(function (fn) { fn(); });
    });
    await page.locator('.tab-btn[data-tab="outings"]').click();
    await expect(page.locator("#outingsList")).toContainText("No outings yet");
    await expect(page.locator("#outingsList")).not.toContainText("LOADTEST Saturday outing");
  });
});
