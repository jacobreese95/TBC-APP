// Group chats: the read receipt ("Seen by N" / "Sent") shows only under my latest saved message,
// the same way DMs show Seen/Delivered only under my last message (ux/group-chat-seen-latest).
// Firebase is fully stubbed: nothing touches live Firebase or real data (LOADTEST text only).
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOTS = process.env.GROUP_SEEN_SHOTS || (fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/ux-group-chat-seen-latest" : null);

// opts.role / opts.ministries for the signed-in user.
async function stubFirebase(page, opts = {}) {
  const cfg = JSON.stringify({ role: opts.role || "member", ministries: opts.ministries || ["Nursery"], pending: !!opts.pending });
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
          "var ME = { name: 'LOADTEST Member', email: 'member@example.invalid', approved: true, role: CFG.role, ministries: CFG.ministries, leaderOf: [] };",
          "var store = { reads: {}, msgs: {} };",
          // Whole Church: 2 unread from others + 1 own (not counted). Nursery: 1 unread. Media (not a member unless admin): 3 unread.
          "store.msgs['Whole Church'] = [",
          "{ uid: 'other-a', name: 'Ann', text: 'LOADTEST hello all', createdAt: ts(T0 + 1000) },",
          "{ uid: 'qa-user', name: 'LOADTEST Member', text: 'LOADTEST mine one', createdAt: ts(T0 + 2000) },",
          "{ uid: 'other-b', name: 'Ben', text: 'LOADTEST hi', createdAt: ts(T0 + 3000) },",
          "{ uid: 'qa-user', name: 'LOADTEST Member', text: 'LOADTEST mine two', createdAt: ts(T0 + 4000) },",
          "{ uid: 'qa-user', name: 'LOADTEST Member', text: 'LOADTEST mine three', createdAt: CFG.pending ? null : ts(T0 + 5000) }];",
          // Ann read after my latest saved message; Ben read before it.
          "store.reads['Whole Church'] = { 'other-a': ts(T0 + 6000), 'ben-pending': null };",
          "delete store.reads['Whole Church']['ben-pending'];",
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
          "window.__setChatRead = function (room, uid, ms) { store.reads[room] = store.reads[room] || {}; store.reads[room][uid] = ts(ms); notify(); };",
          "window.__addChatMsg = function (room, uid, text, ms) { store.msgs[room].push({ uid: uid, name: uid, text: text, createdAt: ts(ms) }); notify(); };",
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


async function shot(page, name, width) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name + "-" + width + ".png"), fullPage: false });
}

const bubble = (page, text) => page.locator("#chat-messages .message", { hasText: text });

async function openRoom(page) {
  await page.goto("/chat-room.html?room=" + encodeURIComponent("Whole Church"));
  await expect(bubble(page, "LOADTEST mine three")).toBeVisible();
}

for (const width of [390, 1280]) {
  test.describe("Group chat receipt under latest own message @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });

    test("only my latest message shows the receipt; it updates as others read", async ({ page }) => {
      await stubFirebase(page);
      await openRoom(page);
      await expect(page.locator("#chat-messages .chat-seen")).toHaveCount(1);
      await expect(bubble(page, "LOADTEST mine one").locator(".chat-seen")).toHaveCount(0);
      await expect(bubble(page, "LOADTEST mine two").locator(".chat-seen")).toHaveCount(0);
      await expect(bubble(page, "LOADTEST mine three").locator(".chat-seen")).toHaveText("Seen by 1");
      await expect(page.locator("#chat-messages .message.received .chat-seen")).toHaveCount(0);
      await shot(page, "seen-by-1", width);

      // Ben reads after my latest message: Seen by 2.
      await page.evaluate(() => window.__setChatRead("Whole Church", "other-b", Date.now()));
      await expect(bubble(page, "LOADTEST mine three").locator(".chat-seen")).toHaveText("Seen by 2");
      await expect(page.locator("#chat-messages .chat-seen")).toHaveCount(1);

      // Someone else posts: my latest is unchanged, so the receipt stays under it.
      await page.evaluate(() => window.__addChatMsg("Whole Church", "other-a", "LOADTEST later reply", Date.now() + 1000));
      await expect(bubble(page, "LOADTEST later reply")).toBeVisible();
      await expect(bubble(page, "LOADTEST mine three").locator(".chat-seen")).toHaveText("Seen by 2");
      await expect(page.locator("#chat-messages .chat-seen")).toHaveCount(1);

      // I post again: the receipt moves to my new latest message, which nobody has read yet.
      await page.evaluate(() => window.__addChatMsg("Whole Church", "qa-user", "LOADTEST mine four", Date.now() + 2000));
      await expect(bubble(page, "LOADTEST mine four").locator(".chat-seen")).toHaveText("Sent");
      await expect(bubble(page, "LOADTEST mine three").locator(".chat-seen")).toHaveCount(0);
      await expect(page.locator("#chat-messages .chat-seen")).toHaveCount(1);
      await shot(page, "sent-latest", width);
    });

  });
}
