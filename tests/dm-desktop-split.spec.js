// Direct messages: desktop split view (ux/dm-desktop-split). From 900px wide, messages.html shows
// the conversation list on the left and the open thread (or new-message picker) on the right, with
// the open conversation marked aria-current in the list and a placeholder when none is open.
// Below 900px the single-column views are unchanged. Firebase is fully stubbed: nothing touches
// live Firebase or real data.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOTS = process.env.DM_SPLIT_SHOTS || (fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/ux-dm-desktop-split" : null);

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

async function openList(page) {
  await page.goto("/messages.html");
  await expect(page.locator('#dm-conv-list .dm-conv[data-uid="approved-bob"]')).toBeVisible();
  await expect(page.locator('#dm-conv-list .dm-conv[data-uid="approved-amy"]')).toBeVisible();
}

const box = async (loc) => loc.boundingBox();

for (const width of [1280, 1024]) {
  test.describe("DM desktop split view @ " + width + "px", () => {
    test.use({ viewport: { width, height: 800 } });

    test("list stays on the left beside the thread; open conversation is marked; switching works", async ({ page }) => {
      await stubFirebase(page);
      await openList(page);
      await expect(page.locator("#dm-split-placeholder")).toBeVisible();
      await expect(page.locator("#dm-thread-view")).toBeHidden();
      await shot(page, "list-idle", width);

      await page.locator('#dm-conv-list .dm-conv[data-uid="approved-bob"]').click();
      await expect(page.locator("#dm-thread-name")).toHaveText("Bob Approved");
      await expect(page.locator(".dm-messages .message")).toHaveCount(4);
      await expect(page.locator("#dm-list-view")).toBeVisible();
      await expect(page.locator("#dm-split-placeholder")).toBeHidden();
      const list = await box(page.locator("#dm-list-view"));
      const thread = await box(page.locator("#dm-thread-view"));
      expect(list.x + list.width, "list is left of the thread").toBeLessThanOrEqual(thread.x + 1);
      expect(Math.abs(list.y - thread.y), "panes start at the same height").toBeLessThan(4);
      await expect(page.locator('#dm-conv-list .dm-conv[data-uid="approved-bob"]')).toHaveAttribute("aria-current", "true");
      await expect(page.locator('#dm-conv-list .dm-conv[aria-current="true"]')).toHaveCount(1);
      await shot(page, "thread-bob", width);

      // Switch to the other conversation from the list without going back.
      await page.locator('#dm-conv-list .dm-conv[data-uid="approved-amy"]').click();
      await expect(page.locator("#dm-thread-name")).toHaveText("Amy Approved");
      await expect(page.locator(".dm-messages .message")).toHaveCount(1);
      await expect(page.locator("#dm-list-view")).toBeVisible();
      await expect(page.locator('#dm-conv-list .dm-conv[data-uid="approved-amy"]')).toHaveAttribute("aria-current", "true");
      await expect(page.locator('#dm-conv-list .dm-conv[data-uid="approved-bob"]')).not.toHaveAttribute("aria-current", "true");
      await shot(page, "thread-amy", width);

      // Composer still works in the split layout.
      await expect(page.locator("#dm-input")).toBeVisible();
      await expect(page.locator("#dm-send-btn")).toBeVisible();

      // The "Messages" back link is visually hidden on desktop but still in the DOM and tab order.
      const back = page.locator("#dm-thread-back");
      await expect(back).toHaveCount(1);
      // Playwright counts a clipped 1px element as visible, so check the computed style instead.
      const hs = await back.evaluate((el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return { clip: c.clip, clipPath: c.clipPath, w: r.width, h: r.height, display: c.display }; });
      expect(hs.display, "still rendered, not display:none").not.toBe("none");
      expect(hs.clip === "rect(0px, 0px, 0px, 0px)" || hs.clipPath === "inset(50%)", "visually clipped: " + JSON.stringify(hs)).toBe(true);
      expect(hs.h <= 1, "back link takes no visible space: " + JSON.stringify(hs)).toBe(true);
      await expect(back).toHaveAccessibleName(/Messages/);
      await expect(page.locator("#dm-thread-name")).toHaveText("Amy Approved");
      await shot(page, "backlink-hidden", width);
      // Keyboard focus reveals it, and Enter closes the thread; the placeholder returns and the mark clears.
      // Programmatic .focus() does not trigger :focus-visible in Chromium, so tab to it with the keyboard.
      for (let i = 0; i < 40 && !(await back.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
      await expect(back).toBeFocused();
      expect(await back.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
      await expect(back).toBeVisible();
      const focusBox = await back.boundingBox();
      expect(focusBox.width, "back link shows again on keyboard focus").toBeGreaterThan(20);
      await shot(page, "backlink-focused", width);
      await page.keyboard.press("Enter");
      await expect(page.locator("#dm-thread-view")).toBeHidden();
      await expect(page.locator("#dm-list-view")).toBeVisible();
      await expect(page.locator("#dm-split-placeholder")).toBeVisible();
      await expect(page.locator('#dm-conv-list .dm-conv[aria-current="true"]')).toHaveCount(0);
    });

    test("deep link ?to= opens the thread with the list beside it; new-message picker uses the right pane", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/messages.html?to=approved-bob");
      await expect(page.locator("#dm-thread-name")).toHaveText("Bob Approved");
      await expect(page.locator("#dm-list-view")).toBeVisible();
      await expect(page.locator('#dm-conv-list .dm-conv[data-uid="approved-bob"]')).toHaveAttribute("aria-current", "true");

      await page.locator("#dm-new-btn").click();
      await expect(page.locator("#dm-picker-view")).toBeVisible();
      await expect(page.locator("#dm-list-view")).toBeVisible();
      const list = await box(page.locator("#dm-list-view"));
      const picker = await box(page.locator("#dm-picker-view"));
      expect(list.x + list.width).toBeLessThanOrEqual(picker.x + 1);
      await shot(page, "picker", width);
      await page.locator('#dm-picker-list .dm-conv[data-uid="approved-amy"]').click();
      await expect(page.locator("#dm-thread-name")).toHaveText("Amy Approved");
      await expect(page.locator("#dm-list-view")).toBeVisible();
    });

    test("no horizontal overflow and the composer stays inside the viewport", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/messages.html?to=approved-bob");
      await expect(page.locator(".dm-messages .message")).toHaveCount(4);
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bottom: document.querySelector("#dm-composer").getBoundingClientRect().bottom, ih: window.innerHeight }));
      expect(o.sw).toBeLessThanOrEqual(o.iw);
      expect(o.bottom).toBeLessThanOrEqual(o.ih + 1);
    });
  });
}

for (const width of [390, 768]) {
  test.describe("DM single column @ " + width + "px (unchanged)", () => {
    test.use({ viewport: { width, height: 844 } });

    test("opening a thread hides the list; back returns to the list; no placeholder", async ({ page }) => {
      await stubFirebase(page);
      await openList(page);
      await expect(page.locator("#dm-split-placeholder")).toBeHidden();
      await shot(page, "list", width);
      await page.locator('#dm-conv-list .dm-conv[data-uid="approved-bob"]').click();
      await expect(page.locator("#dm-thread-name")).toHaveText("Bob Approved");
      await expect(page.locator("#dm-list-view")).toBeHidden();
      await expect(page.locator("#dm-split-placeholder")).toBeHidden();
      await expect(page.locator("#dm-thread-back")).toBeVisible();
      await shot(page, "thread", width);
      await page.locator("#dm-thread-back").click();
      await expect(page.locator("#dm-list-view")).toBeVisible();
      await expect(page.locator("#dm-thread-view")).toBeHidden();
      await expect(page.locator("#dm-split-placeholder")).toBeHidden();
    });
  });
}

test("resizing across 900px switches between split and single column", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await stubFirebase(page);
  await page.goto("/messages.html?to=approved-bob");
  await expect(page.locator(".dm-messages .message")).toHaveCount(4);
  await expect(page.locator("#dm-list-view")).toBeVisible();
  await page.setViewportSize({ width: 899, height: 800 });
  await expect(page.locator("#dm-list-view")).toBeHidden();
  await expect(page.locator("#dm-thread-view")).toBeVisible();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.locator("#dm-list-view")).toBeVisible();
});
