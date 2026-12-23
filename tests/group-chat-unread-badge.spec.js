// Nav badge (drawer "Messages" link + home Messages tile) includes unread group-chat
// messages from ministry rooms the user is a member of, and clears after opening the room.
// Firebase is fully stubbed: nothing touches live Firebase or real data (LOADTEST text only).
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOTS = process.env.GROUP_BADGE_SHOTS || (fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/feat-group-chat-unread-badge" : null);

// opts.role / opts.ministries for the signed-in user.
async function stubFirebase(page, opts = {}) {
  const cfg = JSON.stringify({ role: opts.role || "member", ministries: opts.ministries || ["Nursery"] });
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var CFG = " + cfg + ";\n" +
        [
          "var T0 = Date.now() - 3600000;",
          "function ts(ms) { return { __ts: ms, toMillis: function () { return ms; } }; }",
          "var ME = { name: 'LOADTEST Member', email: 'member@example.invalid', approved: true, role: CFG.role, ministries: CFG.ministries, leaderOf: ['Nursery'] }; // leads a group, so the Messages entry (and its combined badge) is shown",
          "var store = { reads: {}, msgs: {} };",
          // Whole Church: 2 unread from others + 1 own (not counted). Nursery: 1 unread. Media (not a member unless admin): 3 unread.
          "store.msgs['Whole Church'] = [",
          "  { uid: 'other-a', text: 'LOADTEST wc 1', createdAt: ts(T0 + 1000) },",
          "  { uid: 'qa-user', text: 'LOADTEST mine', createdAt: ts(T0 + 2000) },",
          "  { uid: 'other-b', text: 'LOADTEST wc 2', createdAt: ts(T0 + 3000) }];",
          "store.msgs['Nursery'] = [",
          "  { uid: 'other-a', text: 'LOADTEST old nursery', createdAt: ts(T0 - 5000) },",
          "  { uid: 'other-a', text: 'LOADTEST nursery new', createdAt: ts(T0 + 4000) }];",
          "store.reads['Nursery'] = { 'qa-user': ts(T0) };",
          "store.msgs['Media'] = [1, 2, 3].map(function (i) { return { uid: 'other-c', text: 'LOADTEST media ' + i, createdAt: ts(T0 + 5000 + i) }; });",
          "store.msgs['Music Ministry'] = []; store.msgs['Sentry'] = [];",
          // One unread DM from approved-bob.
          "var dm = [{ senderId: 'approved-bob', senderName: 'Bob', text: 'LOADTEST dm', clientId: 'd1', createdAt: ts(T0 + 9000) }];",
          "window.__reads = []; window.__msgListeners = [];",
          // Persist read markers across page loads (the stub is rebuilt on every navigation).
          "try { var saved = JSON.parse(sessionStorage.getItem('gb-reads') || 'null'); if (saved) Object.keys(saved).forEach(function (room) { store.reads[room] = store.reads[room] || {}; Object.keys(saved[room]).forEach(function (u) { store.reads[room][u] = ts(saved[room][u]); }); }); } catch (e) {}",
          "var listeners = [];",
          "function notify() { listeners.slice().forEach(function (l) { setTimeout(l, 0); }); }",
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; }, metadata: { hasPendingWrites: false } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); }, metadata: { fromCache: false } }; }",
          "function query(name, p, lim, desc) { p = p || name;",
          "  var q = {",
          "    where: function () { return q; },",
          "    orderBy: function (f, dir) { return query(name, p, lim, dir === 'desc'); },",
          "    limit: function (n) { return query(name, p, n, desc); },",
          "    doc: function (id) { return docRef(name, id, p + '/' + id); },",
          "    get: function () { return Promise.resolve(listSnap()); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; var l = function () { cb(listSnap()); }; listeners.push(l); setTimeout(l, 0);",
          "      return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; },",
          "    add: function (data) { return Promise.resolve({ id: 'x' }); }",
          "  };",
          "  function listSnap() {",
          "    var parts = p.split('/'); var docs = [];",
          "    if (p === 'users') docs = [snapDoc('qa-user', ME), snapDoc('approved-bob', { name: 'Bob', approved: true })];",
          "    else if (parts[0] === 'conversations' && parts[2] === 'messages') docs = dm.map(function (m) { return snapDoc(m.clientId, m); });",
          "    else if (p === 'conversations') { var d = snapDoc('approved-bob__qa-user', { participants: ['approved-bob', 'qa-user'] }); d.ref = docRef('conversations', 'approved-bob__qa-user'); docs = [d]; }",
          "    else if (parts[0] === 'chats' && parts[2] === 'messages') {",
          "      window.__msgListeners.push({ room: parts[1], limit: lim || null });",
          "      var arr = (store.msgs[parts[1]] || []).slice().sort(function (a, b) { return b.createdAt.__ts - a.createdAt.__ts; });",
          "      if (!desc) arr.reverse();",
          "      if (lim) arr = arr.slice(0, lim);",
          "      docs = arr.map(function (m, i) { return snapDoc('m' + i, m); });",
          "    } else if (parts[0] === 'chats' && parts[2] === 'reads') {",
          "      var r = store.reads[parts[1]] || {};",
          "      docs = Object.keys(r).map(function (k) { return snapDoc(k, { uid: k, lastReadAt: r[k] }); });",
          "    }",
          "    return snapList(docs);",
          "  }",
          "  return q;",
          "}",
          "function docRef(name, id, p) { p = p || name + '/' + id; var parts = p.split('/');",
          "  return {",
          "    id: id,",
          "    get: function () {",
          "      if (parts[0] === 'users') return Promise.resolve(snapDoc(id, id === 'qa-user' ? ME : { name: 'Bob', approved: true }));",
          "      if (parts[0] === 'chats' && parts[2] === 'reads') { var r = (store.reads[parts[1]] || {})[id]; return Promise.resolve(snapDoc(id, r ? { uid: id, lastReadAt: r } : null)); }",
          "      if (parts[0] === 'chats' && parts.length === 2) return Promise.resolve(snapDoc(id, null));",
          "      return Promise.resolve(snapDoc(id, null));",
          "    },",
          "    set: function (data) {",
          "      if (parts[0] === 'chats' && parts[2] === 'reads') {",
          "        window.__reads.push(p);",
          "        store.reads[parts[1]] = store.reads[parts[1]] || {};",
          "        store.reads[parts[1]][id] = ts(Date.now());",
          "        try { var out = {}; Object.keys(store.reads).forEach(function (room) { out[room] = {}; Object.keys(store.reads[room]).forEach(function (u) { out[room][u] = store.reads[room][u].__ts; }); }); sessionStorage.setItem('gb-reads', JSON.stringify(out)); } catch (e) {}",
          "        notify();",
          "      }",
          "      return Promise.resolve();",
          "    },",
          "    update: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; var l = function () { return docRef(name, id, p).get().then(function (d) { cb(d); }); }; listeners.push(l); setTimeout(l, 0); return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; },",
          "    collection: function (sub) { return query(sub, p + '/' + sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {} }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return ts(Date.now()); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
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
        "  var user = { uid: 'qa-user', email: 'member@example.invalid', displayName: 'LOADTEST Member', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } };",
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
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return {}; } }; };" })
  );
  await page.route("**/api/push/**", (route) => route.fulfill({ contentType: "application/json", body: '{"ok":true,"configured":false}' }));
  await page.addInitScript(() => {
    if (navigator.serviceWorker) navigator.serviceWorker.register = function () { return Promise.resolve({ scope: "stub" }); };
  });
}

async function shot(page, name, width, openDrawer) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  if (openDrawer) {
    await page.locator(".hamburger").first().click();
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: path.join(SHOTS, name + "-" + width + ".png"), fullPage: false });
  if (openDrawer) {
    await page.keyboard.press("Escape").catch(() => {});
    await page.evaluate(() => { document.querySelectorAll(".nav-drawer.open, .nav-overlay.open, #drawer.open, #overlay.open").forEach((e) => e.classList.remove("open")); });
  }
}

for (const width of [390, 1280]) {
  test.describe("Group chat unread in nav badge @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });

    test("home tile and drawer badge count DM + group unread, only for rooms I belong to", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/index.html");
      // 1 DM + Whole Church 2 + Nursery 1 = 4; Media (not a member) is not counted.
      await expect(page.locator("#btn-messages .dm-tile-badge")).toHaveText("4");
      await expect.poll(() => page.evaluate(() => window.__tbcGroupUnread)).toBe(3);
      expect(await page.evaluate(() => window.__tbcDMUnread)).toBe(1);
      await shot(page, "home-badge", width);
      await page.locator(".hamburger").first().click();
      await expect(page.locator("#drawer-messages .dm-nav-badge")).toHaveText("4");
      await page.waitForTimeout(400);
      await shot(page, "drawer-badge", width, false);
    });

    test("rooms I don't belong to are never queried; each room reads at most the last 50 messages", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/index.html");
      await expect(page.locator("#btn-messages .dm-tile-badge")).toHaveText("4");
      const rooms = await page.evaluate(() => Array.from(new Set(window.__msgListeners.map((l) => l.room))).sort());
      expect(rooms).toEqual(["Nursery", "Whole Church"]);
      // Badge listeners (limit 50). notifications.js separately reads the latest 25 for its bell.
      const limits = await page.evaluate(() => window.__msgListeners.map((l) => l.limit));
      expect(limits.filter((l) => l === 50).length).toBeGreaterThanOrEqual(2);
      expect(limits.every((l) => l === 50 || l === 25)).toBe(true);
    });

    test("admin counts every ministry room", async ({ page }) => {
      await stubFirebase(page, { role: "admin" });
      await page.goto("/index.html");
      // 1 DM + 2 WC + 1 Nursery + 3 Media = 7
      await expect(page.locator("#btn-messages .dm-tile-badge")).toHaveText("7");
    });

    test("opening a room marks it read and the badge drops; all rooms read leaves only DM unread", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/index.html");
      await expect(page.locator("#btn-messages .dm-tile-badge")).toHaveText("4");
      await page.goto("/chat-room.html?room=" + encodeURIComponent("Whole Church"));
      await expect.poll(() => page.evaluate(() => window.__reads.some((p) => p.indexOf("Whole Church") !== -1))).toBe(true);
      await page.goto("/index.html");
      // Whole Church cleared: 1 DM + 1 Nursery = 2
      await expect(page.locator("#btn-messages .dm-tile-badge")).toHaveText("2");
      await shot(page, "after-opening-whole-church", width);
      await page.goto("/chat-room.html?room=Nursery");
      await expect.poll(() => page.evaluate(() => window.__reads.some((p) => p.indexOf("Nursery") !== -1))).toBe(true);
      await page.goto("/chat.html");
      await expect(page.locator("#drawer-messages .dm-nav-badge")).toHaveText("1");
      await page.locator(".hamburger").first().click();
      await page.waitForTimeout(400);
      await shot(page, "chat-list-after-reading-rooms", width);
    });
  });
}
