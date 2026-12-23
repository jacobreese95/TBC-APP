// Direct messages: the conversation list shows a read receipt ("Seen" / "Delivered") under the
// time when the latest message in a conversation is mine (ux/dm-read-receipt-status).
// Firebase is fully stubbed: nothing touches live Firebase or real data.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOTS = process.env.DM_RECEIPT_SHOTS || (fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/ux-dm-read-receipt-status" : null);

const USERS = {
  "qa-user": { name: "Jane Doe", email: "jane@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "approved-bob": { name: "Bob Approved", email: "bob@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "approved-amy": { name: "Amy Approved", email: "amy@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
};
const CID = "approved-bob__qa-user";

// Thread fixture (fake LOADTEST data). m3 is Jane's newest message; m4 stays "Sending..." when opts.pending.
function fixture(opts) {
  const t0 = Date.now() - 10 * 60 * 1000;
  const ts = (ms) => ({ __ts: ms, toMillis: null });
  const msgs = [
    { id: "m1", senderId: "approved-bob", senderName: "Bob Approved", text: "LOADTEST Hi Jane, see you Sunday", createdAt: ts(t0) },
    { id: "m2", senderId: "qa-user", senderName: "Jane Doe", text: "LOADTEST Hi Bob! Yes, I'll be there", createdAt: ts(t0 + 60000) },
    { id: "m3", senderId: "approved-bob", senderName: "Bob Approved", text: "LOADTEST Great, see you then", createdAt: ts(t0 + 120000) },
    { id: "m4", senderId: "qa-user", senderName: "Jane Doe", text: "LOADTEST Bringing the cookies", createdAt: opts.pending ? null : ts(t0 + 180000) },
  ];
  return msgs;
}

async function stubFirebase(page, opts = {}) {
  const cfg = JSON.stringify({ users: USERS, cid: CID, msgs: fixture(opts), failDelete: !!opts.failDelete, reads: opts.reads || {} });
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var CFG = " + cfg + ";\n" +
        [
          "var USERS = CFG.users;",
          "var store = { convs: {}, msgs: {}, reads: {} };",
          "store.convs[CFG.cid] = { participants: ['approved-bob', 'qa-user'], participantNames: { 'qa-user': 'Jane Doe', 'approved-bob': 'Bob Approved' }, lastMessage: '', lastSenderId: 'qa-user' };",
          "store.msgs[CFG.cid] = {};",
          "CFG.msgs.forEach(function (m) { var d = Object.assign({}, m); var id = d.id; delete d.id; d.clientId = id; store.msgs[CFG.cid][id] = d; });",
          "store.reads[CFG.cid] = CFG.reads;",
          "store.convs['approved-amy__qa-user'] = { participants: ['approved-amy', 'qa-user'], participantNames: { 'qa-user': 'Jane Doe', 'approved-amy': 'Amy Approved' }, lastMessage: '', lastSenderId: 'approved-amy' };",
          "store.msgs['approved-amy__qa-user'] = { a1: { senderId: 'approved-amy', senderName: 'Amy Approved', text: 'LOADTEST Amy here', clientId: 'a1', createdAt: tsObj(Date.now() - 60 * 60 * 1000) } };",
          "store.reads['approved-amy__qa-user'] = {};",
          "window.__deletes = []; window.__convUpdates = [];",
          "function ms(t) { return t && t.__ts ? t.__ts : 0; }",
          "function refreshPreviewField() { var all = Object.keys(store.msgs[CFG.cid]).map(function (k) { return store.msgs[CFG.cid][k]; }).filter(function (m) { return m.createdAt; });",
          "  all.sort(function (a, b) { return ms(a.createdAt) - ms(b.createdAt); }); var last = all[all.length - 1];",
          "  var c = store.convs[CFG.cid]; if (c.__previewInit) return; c.__previewInit = true;",
          "  c.lastMessage = last ? last.text.slice(0, 200) : ''; c.lastSenderId = last ? last.senderId : ''; c.lastMessageAt = last ? last.createdAt : null; }",
          "refreshPreviewField();",
          "var listeners = [];",
          "function notify() { listeners.slice().forEach(function (l) { setTimeout(function () { l(); }, 0); }); }",
          "Object.keys(store.msgs[CFG.cid]).forEach(function (k) { var c = store.msgs[CFG.cid][k].createdAt; if (c) c.toMillis = function () { return c.__ts; }; });",
          "function tsObj(v) { return { __ts: v, toMillis: function () { return v; } }; }",
          "function snapDoc(id, data, pending) { return { id: id, exists: !!data, data: function () { return data; }, metadata: { hasPendingWrites: !!pending } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); }, metadata: { fromCache: false } }; }",
          "function denied() { var e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; return Promise.reject(e); }",
          "function query(name, p, filters, lim, desc) { p = p || name; filters = filters || [];",
          "  var q = {",
          "    where: function (f, op, v) { return query(name, p, filters.concat([[f, op, v]]), lim, desc); },",
          "    orderBy: function (f, dir) { return query(name, p, filters, lim, dir === 'desc'); },",
          "    limit: function (n) { return query(name, p, filters, n, desc); },",
          "    doc: function (id) { return docRef(name, id, p + '/' + id); },",
          "    get: function () { return Promise.resolve(listSnap()); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; var l = function () { cb(listSnap()); }; listeners.push(l); setTimeout(l, 0);",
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
          "      docs = Object.keys(r).map(function (k) { return snapDoc(k, { uid: k, lastReadAt: tsObj(r[k]) }); });",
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
          "    get: function () { return Promise.resolve(snapDoc(id, readData())); },",
          "    set: function (data) {",
          "      if (parts[0] === 'conversations' && parts.length === 2) { store.convs[id] = Object.assign({}, store.convs[id] || {}, data); notify(); }",
          "      return Promise.resolve();",
          "    },",
          "    update: function (data) {",
          "      if (parts[0] === 'conversations' && parts.length === 2) { window.__convUpdates.push({ path: p, data: data }); store.convs[id] = Object.assign({}, store.convs[id] || {}, data); notify(); }",
          "      return Promise.resolve();",
          "    },",
          "    delete: function () {",
          "      if (parts[0] === 'conversations' && parts[2] === 'messages') {",
          "        window.__deletes.push(p);",
          "        if (CFG.failDelete) return denied();",
          "        delete store.msgs[parts[1]][id]; notify();",
          "      }",
          "      return Promise.resolve();",
          "    },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { var s = snapList([]); s.metadata = { fromCache: false }; cb(s); }, 0); return function () {}; },",
          "    collection: function (sub) { return query(sub, p + '/' + sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {},",
          "  runTransaction: function (fn) { var tx = { get: function (ref) { return ref.get(); }, update: function (ref, d) { ref.update(d); return tx; }, set: function (ref, d) { ref.set(d); return tx; } }; return Promise.resolve().then(function () { return fn(tx); }); } }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return { __ts: Date.now() }; }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
          "window.firebase = window.firebase || {};",
          "window.firebase.firestore = firestore;",
          // Test hook: the other participant deletes / the recipient reads (simulated remote change).
          "window.__store = store;",
          "window.__setRead = function (cid, uid, ms) { store.reads[cid] = store.reads[cid] || {}; store.reads[cid][uid] = ms; notify(); };",
          "window.__addMsg = function (cid, id, senderId, text, ms) { store.msgs[cid] = store.msgs[cid] || {}; store.msgs[cid][id] = { senderId: senderId, senderName: senderId, text: text, clientId: id, createdAt: ms ? tsObj(ms) : null }; notify(); };",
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



async function shot(page, name, width) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name + "-" + width + ".png"), fullPage: false });
}

const bobRow = (page) => page.locator('#dm-conv-list .dm-conv[data-uid="approved-bob"]');
const amyRow = (page) => page.locator('#dm-conv-list .dm-conv[data-uid="approved-amy"]');

async function openList(page) {
  await page.goto("/messages.html");
  await expect(bobRow(page)).toBeVisible();
  await expect(amyRow(page)).toBeVisible();
}

for (const width of [390, 1280]) {
  test.describe("DM list read receipts @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });

    test("my last message shows Delivered, then Seen once the other person reads; their last message shows no receipt", async ({ page }) => {
      await stubFirebase(page);
      await openList(page);
      // Bob thread: latest message (m4) is mine -> Delivered.
      await expect(bobRow(page).locator(".dm-conv-receipt")).toHaveText("Delivered");
      // Amy thread: latest message is Amy's -> no receipt.
      await expect(amyRow(page).locator(".dm-conv-receipt")).toHaveCount(0);
      await shot(page, "list-delivered", width);

      // Bob opens the thread after my message: Seen, live.
      await page.evaluate((cid) => window.__setRead(cid, "approved-bob", Date.now()), CID);
      await expect(bobRow(page).locator(".dm-conv-receipt")).toHaveText("Seen");
      await expect(bobRow(page).locator(".dm-conv-receipt")).toHaveClass(/is-seen/);
      await shot(page, "list-seen", width);

      // Bob replies: the latest message is his, so the receipt goes away.
      await page.evaluate((cid) => window.__addMsg(cid, "m5", "approved-bob", "LOADTEST Thanks Jane", Date.now() + 1000), CID);
      await expect(bobRow(page).locator(".dm-conv-last")).toHaveText("LOADTEST Thanks Jane");
      await expect(bobRow(page).locator(".dm-conv-receipt")).toHaveCount(0);

      // I reply: Delivered again (Bob has not read since).
      await page.evaluate((cid) => window.__addMsg(cid, "m6", "qa-user", "LOADTEST You're welcome", Date.now() + 2000), CID);
      await expect(bobRow(page).locator(".dm-conv-last")).toHaveText("You: LOADTEST You're welcome");
      await expect(bobRow(page).locator(".dm-conv-receipt")).toHaveText("Delivered");
    });

    test("a message still sending shows no receipt; the thread's own Seen/Delivered is unchanged", async ({ page }) => {
      await stubFirebase(page);
      await openList(page);
      await page.evaluate((cid) => window.__addMsg(cid, "m7", "qa-user", "LOADTEST On my way", null), CID);
      await expect(bobRow(page).locator(".dm-conv-receipt")).toHaveCount(0);
      await bobRow(page).click();
      await expect(page.locator("#dm-thread-name")).toHaveText("Bob Approved");
      await expect(page.locator("#dm-seen-indicator")).toHaveCount(1);
    });
  });
}
