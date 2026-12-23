// DM new thread: opening a conversation that has no conversations/{cid} doc yet (New message ->
// pick a member, before the first send) must show the empty "Say hello" state, not
// "Could not load this conversation right now", and must not read the messages/reads
// subcollections or write reads (the rules deny those while the parent doc is missing).
// The stub enforces that rule: subcollection listeners/writes on a missing conversation fail
// with permission-denied, and a direct get/listen of a missing conversation doc is denied too.
// Firebase is fully stubbed: nothing touches live Firebase or real data.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOTS = process.env.DM_NEW_SHOTS || (fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/fix-dm-new-thread" : null);
const PREFIX = process.env.DM_NEW_PREFIX || "after";

const USERS = {
  "qa-user": { name: "Jane Doe", email: "jane@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "approved-bob": { name: "Bob Approved", email: "bob@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
};
const CID = "approved-bob__qa-user";

async function stubFirebase(page) {
  const cfg = JSON.stringify({ users: USERS, cid: CID });
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var CFG = " + cfg + ";\n" +
        [
          "var USERS = CFG.users;",
          "var store = { convs: {}, msgs: {}, reads: {} };",
          "window.__denied = []; window.__attached = []; window.__readWrites = [];",
          "var listeners = [];",
          "function notify() { listeners.slice().forEach(function (l) { setTimeout(function () { l(); }, 0); }); }",
          "function tsObj(v) { return { __ts: v, toMillis: function () { return v; } }; }",
          "function ms(t) { return t && t.__ts ? t.__ts : 0; }",
          "function srv(v) { return v && v.__ts && !v.toMillis ? tsObj(v.__ts) : v; }",
          "function fix(d) { Object.keys(d).forEach(function (k) { d[k] = srv(d[k]); if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && !d[k].toMillis) { Object.keys(d[k]).forEach(function (j) { d[k][j] = srv(d[k][j]); }); } }); return d; }",
          "function deniedErr() { var e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; return e; }",
          "function denied(p) { window.__denied.push(p); return Promise.reject(deniedErr()); }",
          "function snapDoc(id, data, pending) { return { id: id, exists: !!data, data: function () { return data; }, metadata: { hasPendingWrites: !!pending } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); }, metadata: { fromCache: false } }; }",
          // rules: subcollections readable/writable only by participants of an EXISTING conversation
          "function subOk(cid) { var c = store.convs[cid]; return !!c && (c.participants || []).indexOf('qa-user') !== -1; }",
          "function query(name, p, filters, lim, desc) { p = p || name; filters = filters || [];",
          "  var q = {",
          "    where: function (f, op, v) { return query(name, p, filters.concat([[f, op, v]]), lim, desc); },",
          "    orderBy: function (f, dir) { return query(name, p, filters, lim, dir === 'desc'); },",
          "    limit: function (n) { return query(name, p, filters, n, desc); },",
          "    doc: function (id) { return docRef(name, id, p + '/' + id); },",
          "    get: function () { return Promise.resolve(listSnap()); },",
          "    onSnapshot: function (a, b, c) { var cb = typeof a === 'function' ? a : b; var err = typeof a === 'function' ? b : c; var parts = p.split('/');",
          "      if (parts[0] === 'conversations' && parts.length === 3 && !subOk(parts[1])) {",
          "        window.__denied.push('listen ' + p); setTimeout(function () { if (err) err(deniedErr()); }, 0); return function () {}; }",
          "      if (parts[0] === 'conversations' && parts.length === 3) window.__attached.push(p);",
          "      var l = function () { cb(listSnap()); }; listeners.push(l); setTimeout(l, 0);",
          "      return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; },",
          "    add: function () { return Promise.resolve({ id: 'x' }); }",
          "  };",
          "  function listSnap() {",
          "    var parts = p.split('/'); var docs = [];",
          "    if (p === 'users') {",
          "      docs = Object.keys(USERS).map(function (k) { return snapDoc(k, USERS[k]); });",
          "      filters.forEach(function (f) { if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; }); });",
          "    } else if (p === 'conversations') {",
          "      docs = Object.keys(store.convs).map(function (k) { var d = snapDoc(k, store.convs[k]); d.ref = docRef('conversations', k); return d; });",
          "      filters.forEach(function (f) { if (f[1] === 'array-contains') docs = docs.filter(function (d) { return (d.data().participants || []).indexOf(f[2]) !== -1; }); });",
          "    } else if (parts[0] === 'conversations' && parts[2] === 'messages') {",
          "      var m = store.msgs[parts[1]] || {};",
          "      docs = Object.keys(m).map(function (k) { return snapDoc(k, m[k], !m[k].createdAt); });",
          "      docs.sort(function (a, b) { var x = ms(a.data().createdAt) || Infinity, y = ms(b.data().createdAt) || Infinity; return desc ? y - x : x - y; });",
          "      if (lim) docs = docs.slice(0, lim);",
          "    } else if (parts[0] === 'conversations' && parts[2] === 'reads') {",
          "      var r = store.reads[parts[1]] || {};",
          "      docs = Object.keys(r).map(function (k) { return snapDoc(k, { uid: k, lastReadAt: r[k] }); });",
          "    }",
          "    return snapList(docs);",
          "  }",
          "  return q;",
          "}",
          "function docRef(name, id, p) { p = p || name + '/' + id; var parts = p.split('/');",
          "  function readData() {",
          "    if (parts[0] === 'users' && parts.length === 2) return USERS[id] || null;",
          "    if (parts[0] === 'conversations' && parts.length === 2) return store.convs[id] || null;",
          "    if (parts[0] === 'conversations' && parts[2] === 'messages') return (store.msgs[parts[1]] || {})[id] || null;",
          "    return null;",
          "  }",
          "  return {",
          "    id: id,",
          "    get: function () {",
          "      if (parts[0] === 'conversations' && parts.length === 2 && !store.convs[id]) return denied('get ' + p);",
          "      if (parts[0] === 'conversations' && parts.length === 4 && !subOk(parts[1])) return denied('get ' + p);",
          "      return Promise.resolve(snapDoc(id, readData())); },",
          "    set: function (data) {",
          "      if (parts[0] === 'conversations' && parts.length === 4) {",
          "        if (!subOk(parts[1])) return denied('set ' + p);",
          "        if (parts[2] === 'reads') { store.reads[parts[1]] = store.reads[parts[1]] || {}; store.reads[parts[1]][id] = tsObj(Date.now()); window.__readWrites.push(p); notify(); return Promise.resolve(); }",
          "        if (parts[2] === 'messages') { store.msgs[parts[1]] = store.msgs[parts[1]] || {}; var m = fix(Object.assign({}, data)); m.clientId = m.clientId || id; store.msgs[parts[1]][id] = m; notify(); return Promise.resolve(); }",
          "      }",
          "      if (parts[0] === 'conversations' && parts.length === 2) { store.convs[id] = fix(Object.assign({}, store.convs[id] || {}, data)); store.msgs[id] = store.msgs[id] || {}; notify(); }",
          "      return Promise.resolve();",
          "    },",
          "    update: function (data) {",
          "      if (parts[0] === 'conversations' && parts.length === 2) { if (!store.convs[id]) return denied('update ' + p); store.convs[id] = fix(Object.assign({}, store.convs[id], data)); notify(); }",
          "      return Promise.resolve();",
          "    },",
          "    delete: function () {",
          "      if (parts[0] === 'conversations' && parts[2] === 'messages') { delete (store.msgs[parts[1]] || {})[id]; notify(); }",
          "      return Promise.resolve();",
          "    },",
          "    onSnapshot: function (a, b, c) { var cb = typeof a === 'function' ? a : b; var err = typeof a === 'function' ? b : c;",
          "      if (parts[0] === 'conversations' && parts.length === 2 && !store.convs[id]) { window.__denied.push('listen ' + p); setTimeout(function () { if (err) err(deniedErr()); }, 0); return function () {}; }",
          "      if (parts[0] === 'conversations' && parts.length === 4 && !subOk(parts[1])) { window.__denied.push('listen ' + p); setTimeout(function () { if (err) err(deniedErr()); }, 0); return function () {}; }",
          "      var l = function () { cb(snapDoc(id, readData())); }; listeners.push(l); setTimeout(l, 0);",
          "      return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; },",
          "    collection: function (sub) { return query(sub, p + '/' + sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {},",
          "  runTransaction: function (fn) { var tx = { get: function (ref) { return ref.get(); }, update: function (ref, d) { ref.update(d); return tx; }, set: function (ref, d) { ref.set(d); return tx; } }; return Promise.resolve().then(function () { return fn(tx); }); } }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return { __ts: Date.now() }; }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
          "window.firebase = window.firebase || {};",
          "window.firebase.firestore = firestore;",
          "window.__store = store;",
          // Test hook: the other participant starts the conversation (writes conv doc + a message).
          "window.__otherStarts = function (text) {",
          "  store.convs[CFG.cid] = { participants: ['approved-bob', 'qa-user'], participantNames: { 'qa-user': 'Jane Doe', 'approved-bob': 'Bob Approved' }, lastMessage: text, lastSenderId: 'approved-bob', lastMessageAt: tsObj(Date.now()), updatedAt: tsObj(Date.now()) };",
          "  store.msgs[CFG.cid] = { o1: { senderId: 'approved-bob', senderName: 'Bob Approved', text: text, clientId: 'o1', createdAt: tsObj(Date.now()) } };",
          "  notify();",
          "};",
          "window.__otherSends = function (text) { var id = 'o' + (Object.keys(store.msgs[CFG.cid]).length + 1);",
          "  store.msgs[CFG.cid][id] = { senderId: 'approved-bob', senderName: 'Bob Approved', text: text, clientId: id, createdAt: tsObj(Date.now()) }; notify(); };",
          "})();",
        ].join("\n"),
    })
  );
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: [
        "(function () {",
        "  var user = { uid: 'qa-user', email: 'jane@example.invalid', displayName: 'Jane Doe', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } };",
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

function watchConsole(page) {
  const bag = [];
  page.on("console", (m) => { const t = m.text(); if (/permission|Missing or insufficient/i.test(t)) bag.push(t); });
  return bag;
}

async function shot(page, name, width) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, PREFIX + "-" + name + "-" + width + ".png"), fullPage: false });
}

for (const width of [390, 1280]) {
  test.describe("DM new thread @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });

    test("new thread before the first send shows Say hello, no error, no permission-denied", async ({ page }) => {
      const bag = watchConsole(page);
      await stubFirebase(page);
      await page.goto("/messages.html");
      await expect(page.locator("#dm-conv-list")).toContainText("No messages yet");
      await shot(page, "list", width);
      // New message -> pick Bob (same URL the picker opens)
      await page.goto("/messages.html?to=approved-bob");
      await expect(page.locator("#dm-thread-name")).toHaveText("Bob Approved");
      await page.waitForTimeout(800);
      await expect(page.locator("#dm-messages")).toContainText("Say hello to Bob Approved");
      await expect(page.locator("#dm-messages")).not.toContainText("Could not load");
      await expect(page.locator("#dm-messages [role=alert]")).toHaveCount(0);
      // list still fine
      await shot(page, "new-thread", width);
      const denied = await page.evaluate(() => window.__denied);
      expect(denied, "no denied reads before the first send").toEqual([]);
      expect(bag, "no permission-denied console output").toEqual([]);
      expect(await page.evaluate(() => window.__readWrites), "no read marker written before the conversation exists").toEqual([]);
      // leaving the thread must not write a read marker either
      await page.goto("/messages.html");
      await page.waitForTimeout(400);
      expect(await page.evaluate(() => window.__denied)).toEqual([]);
      expect(bag).toEqual([]);
    });

    test("first send works and the thread listens afterwards", async ({ page }) => {
      const bag = watchConsole(page);
      await stubFirebase(page);
      await page.goto("/messages.html?to=approved-bob");
      await expect(page.locator("#dm-messages")).toContainText("Say hello to Bob Approved");
      await page.fill("#dm-input", "LOADTEST Hello Bob, first message");
      await page.click("#dm-send-btn");
      await expect(page.locator("#dm-messages")).toContainText("LOADTEST Hello Bob, first message");
      await expect(page.locator("#dm-messages")).not.toContainText("Say hello");
      await expect(page.locator("#dm-messages")).not.toContainText("Could not load");
      await expect.poll(() => page.evaluate(() => window.__attached.some((p) => p.endsWith("/messages")))).toBe(true);
      await expect.poll(() => page.evaluate(() => window.__readWrites.length)).toBeGreaterThan(0);
      // a later message from the other participant arrives live
      await page.evaluate(() => window.__otherSends("LOADTEST Hi Jane!"));
      await expect(page.locator("#dm-messages")).toContainText("LOADTEST Hi Jane!");
      await shot(page, "after-first-send", width);
      expect(await page.evaluate(() => window.__denied)).toEqual([]);
      expect(bag).toEqual([]);
    });

    test("the other participant starting the conversation while the thread is open starts listening", async ({ page }) => {
      const bag = watchConsole(page);
      await stubFirebase(page);
      await page.goto("/messages.html?to=approved-bob");
      await expect(page.locator("#dm-messages")).toContainText("Say hello to Bob Approved");
      await page.waitForTimeout(300);
      await page.evaluate(() => window.__otherStarts("LOADTEST Hi Jane, got a minute?"));
      await expect(page.locator("#dm-messages")).toContainText("LOADTEST Hi Jane, got a minute?");
      await expect(page.locator("#dm-messages")).not.toContainText("Could not load");
      await page.evaluate(() => window.__otherSends("LOADTEST Second one"));
      await expect(page.locator("#dm-messages")).toContainText("LOADTEST Second one");
      await shot(page, "other-started", width);
      expect(await page.evaluate(() => window.__denied)).toEqual([]);
      expect(bag).toEqual([]);
    });
  });
}
