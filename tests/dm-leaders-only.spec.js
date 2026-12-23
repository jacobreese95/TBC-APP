// Direct messages are for leaders and admins only (Dec 23). Leaders = approved users whose
// leaderOf lists at least one group; admins = role 'admin'. Members and pending users get no
// Messages entry or badge, and messages.html sends them to chat.html. The new-message picker
// offers only leaders and admins. Firebase is fully stubbed: nothing touches live Firebase.
const { test, expect } = require("@playwright/test");

const USERS = {
  "qa-member": { name: "LOADTEST Member", email: "member@example.invalid", approved: true, role: "member", leaderOf: [], ministries: ["Whole Church"] },
  "qa-roleleader": { name: "LOADTEST Role Leader", email: "rl@example.invalid", approved: true, role: "leader", leaderOf: [], ministries: [] },
  "qa-leader": { name: "LOADTEST Leader", email: "leader@example.invalid", approved: true, role: "leader", leaderOf: ["Nursery"], ministries: ["Nursery"] },
  "qa-leader2": { name: "LOADTEST Leader Two", email: "leader2@example.invalid", approved: true, role: "member", leaderOf: ["Media"], ministries: ["Media"] },
  "qa-admin": { name: "LOADTEST Admin", email: "admin@example.invalid", approved: true, role: "admin", leaderOf: [], ministries: [] },
  "qa-pending": { name: "LOADTEST Pending", email: "pending@example.invalid", approved: false, role: "member", leaderOf: [] },
  "qa-other-member": { name: "LOADTEST Other Member", email: "om@example.invalid", approved: true, role: "member", leaderOf: [] },
};

async function stubFirebase(page, me) {
  const cfg = JSON.stringify({ users: USERS, me });
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var CFG = " + cfg + ";\n" +
        [
          "var USERS = CFG.users, ME = CFG.me;",
          "var T0 = Date.now() - 3600000;",
          "function tsObj(v) { return { __ts: v, toMillis: function () { return v; } }; }",
          "window.__dmQueries = [];",
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; }, metadata: { hasPendingWrites: false } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); }, metadata: { fromCache: false } }; }",
          // One unread DM to me from qa-leader, and unread group chat in Whole Church.
          "var DM_CID = [ME, 'qa-leader'].sort().join('__');",
          "var convs = {}; convs[DM_CID] = { participants: [ME, 'qa-leader'].sort(), lastMessage: 'LOADTEST dm', lastSenderId: 'qa-leader', lastMessageAt: tsObj(T0 + 5000) };",
          "var dmMsgs = [{ senderId: 'qa-leader', senderName: 'LOADTEST Leader', recipientId: ME, participants: [ME, 'qa-leader'].sort(), text: 'LOADTEST dm', clientId: 'd1', createdAt: tsObj(T0 + 5000) }];",
          "function query(name, p, filters) { p = p || name; filters = filters || [];",
          "  var q = {",
          "    where: function (f, op, v) { return query(name, p, filters.concat([[f, op, v]])); }, orderBy: function () { return q; }, limit: function () { return q; },",
          "    doc: function (id) { return docRef(name, id, p + '/' + id); },",
          "    get: function () { return Promise.resolve(listSnap()); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(listSnap()); }, 0); return function () {}; },",
          "    add: function () { return Promise.resolve({ id: 'x' }); }", "  };",
          "  function listSnap() {",
          "    var parts = p.split('/'); var docs = [];",
          "    if (p === 'users') { docs = Object.keys(USERS).map(function (k) { return snapDoc(k, USERS[k]); }); filters.forEach(function (f) { if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; }); }); }",
          "    else if (p === 'conversations') { window.__dmQueries.push(p); docs = Object.keys(convs).map(function (k) { var d = snapDoc(k, convs[k]); d.ref = docRef('conversations', k); return d; }); }",
          "    else if (parts[0] === 'conversations' && parts[2] === 'messages') { window.__dmQueries.push(p); docs = dmMsgs.map(function (m) { return snapDoc(m.clientId, m); }); }",
          "    else if (parts[0] === 'chats' && parts[2] === 'messages') { docs = [snapDoc('g1', { uid: 'qa-other', text: 'LOADTEST group', createdAt: tsObj(T0 + 6000) })]; }",
          "    return snapList(docs);",
          "  }",
          "  return q;",
          "}",
          "function docRef(name, id, p) { p = p || name + '/' + id; var parts = p.split('/');",
          "  function readData() {",
          "    if (parts[0] === 'users' && parts.length === 2) return USERS[id] || null;",
          "    if (parts[0] === 'conversations' && parts.length === 2) return convs[id] || null;",
          "    return null;",
          "  }",
          "  return { id: id,",
          "    get: function () { return Promise.resolve(snapDoc(id, readData())); },",
          "    set: function () { return Promise.resolve(); }, update: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(snapDoc(id, readData())); }, 0); return function () {}; },",
          "    collection: function (sub) { return query(sub, p + '/' + sub); } };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {}, collectionGroup: function (n) { return query(n, 'cg/' + n); } }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return { __ts: Date.now() }; }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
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
        "  var user = { uid: " + JSON.stringify(me) + ", email: 'x@example.invalid', displayName: 'x', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } };",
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
    route.fulfill({ contentType: "application/javascript", body: "window.firebase.storage = function () { return { ref: function () { return {}; } }; };" })
  );
  await page.route("**/api/push/**", (route) => route.fulfill({ contentType: "application/json", body: '{"ok":true,"configured":false}' }));
  await page.addInitScript(() => {
    if (navigator.serviceWorker) navigator.serviceWorker.register = function () { return Promise.resolve({ scope: "stub" }); };
  });
}

for (const width of [390, 1280]) {
  test.describe("DM leaders/admins only @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });

    for (const who of ["qa-leader", "qa-leader2", "qa-admin"]) {
      test(who + ": Messages entry and DM badge are shown; messages.html opens", async ({ page }) => {
        await stubFirebase(page, who);
        await page.goto("/index.html");
        await expect(page.locator("#btn-messages")).toHaveCount(1);
        await expect(page.locator("#drawer-messages")).toHaveCount(1);
        await expect(page.locator("#btn-messages .dm-tile-badge")).toBeVisible();
        await page.goto("/messages.html");
        await expect(page.locator("#dm-new-btn")).toBeVisible();
        expect(page.url()).toContain("/messages.html");
      });

      test(who + ": new-message picker lists only leaders and admins", async ({ page }) => {
        await stubFirebase(page, who);
        await page.goto("/messages.html");
        await page.locator("#dm-new-btn").click();
        const items = page.locator("#dm-picker-list .dm-conv");
        await expect(items.first()).toBeVisible();
        const uids = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-uid")).sort());
        expect(uids).toEqual(["qa-admin", "qa-leader", "qa-leader2"].filter((u) => u !== who).sort());
      });
    }

    for (const who of ["qa-member", "qa-roleleader"]) {
      test(who + ": no Messages entry or DM badge; group unread moves to Chats; no DM queries", async ({ page }) => {
        await stubFirebase(page, who);
        await page.goto("/index.html");
        await expect(page.locator("#btn-chats")).toBeVisible();
        await expect(page.locator("#btn-chats .dm-group-badge")).toBeVisible();
        await expect(page.locator("#btn-messages, #drawer-messages")).toHaveCount(0);
        await expect(page.locator("#drawer-chats .dm-group-badge")).toHaveCount(1);
        expect(await page.locator('a[href$="messages.html"]').count()).toBe(0);
        expect(await page.evaluate(() => window.__dmQueries.length)).toBe(0);
      });

      for (const url of ["/messages.html", "/messages.html?to=qa-leader"]) {
        test(who + ": direct URL " + url + " redirects to chat.html", async ({ page }) => {
          await stubFirebase(page, who);
          await page.goto(url);
          await page.waitForURL(/\/chat\.html/, { timeout: 15_000 });
          await expect(page.locator("#dm-composer")).toHaveCount(0);
        });
      }
    }
  });
}
