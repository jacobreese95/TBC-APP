// Direct messages: the sender can delete ("unsend") their own message.
// Own sent messages get a "..." options button (plus long-press on touch and right-click),
// a Delete menu item and a "Delete this message for everyone?" confirm. Other people's
// messages and messages still "Sending..." get no delete control. A failed delete shows an
// inline error and keeps the message. Firebase is fully stubbed: nothing touches live
// Firebase or real data.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOTS = process.env.DM_UNSEND_SHOTS || (fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/feat/dm-unsend" : null);

const USERS = {
  "qa-user": { name: "Jane Doe", email: "jane@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "approved-bob": { name: "Bob Approved", email: "bob@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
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

const own = (page, id) => page.locator('.dm-messages .message[data-client-id="' + id + '"]');
// The Delete menu / confirm render in a row below the bubble (v2 popover).
const below = (page, id) => page.locator('.dm-messages .dm-msg-below[data-for="' + id + '"]');


// v2 popover checks: the Delete menu is a compact dark pill BELOW the bubble (not inside it),
// right-aligned with it, inside the viewport, and nothing of it is hidden behind the composer.
async function checkPopover(page, id, width) {
  const menu = below(page, id).locator(".dm-msg-menu");
  await expect(menu).toBeVisible();
  await expect(own(page, id).locator(".dm-msg-menu")).toHaveCount(0);
  const g = await page.evaluate((mid) => {
    const bubble = document.querySelector('.dm-messages .message[data-client-id="' + mid + '"]');
    const row = document.querySelector('.dm-messages .dm-msg-below[data-for="' + mid + '"]');
    const m = row.querySelector(".dm-msg-menu");
    const btn = m.querySelector(".dm-msg-menu-delete");
    const b = bubble.getBoundingClientRect(), r = m.getBoundingClientRect();
    const composer = document.querySelector("#dm-composer").getBoundingClientRect();
    const cs = getComputedStyle(m);
    return {
      below: row.classList.contains("dm-msg-above") ? r.bottom <= b.top + 1 : r.top >= b.bottom - 1,
      rightAligned: Math.abs(r.right - b.right) <= 2,
      width: r.width, btnWidth: btn.getBoundingClientRect().width,
      inViewport: r.left >= 0 && r.right <= window.innerWidth,
      clearOfComposer: r.bottom <= composer.top + 1,
      bg: cs.backgroundColor,
      follows: !!(bubble.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) || row.classList.contains("dm-msg-above"),
    };
  }, id);
  expect(g.below, "menu sits below the bubble").toBe(true);
  expect(g.rightAligned, "menu is right-aligned under own bubble").toBe(true);
  expect(g.width, "compact: pill hugs its contents").toBeLessThan(g.btnWidth + 16);
  expect(g.width).toBeLessThan(width * 0.6);
  expect(g.inViewport).toBe(true);
  expect(g.clearOfComposer, "not hidden behind the composer").toBe(true);
  expect(g.follows).toBe(true);
  // dark surface (#1e222b), not white
  expect(g.bg).toBe("rgb(30, 34, 43)");
  // #58 sticky header bar: the popover must sit fully below the header, not under it.
  const hb = await page.evaluate((mid) => {
    const h = document.querySelector("body > header").getBoundingClientRect();
    const m = document.querySelector('.dm-messages .dm-msg-below[data-for="' + mid + '"] .dm-msg-menu').getBoundingClientRect();
    const hit = document.elementFromPoint(m.left + m.width / 2, m.top + m.height / 2);
    return { headerBottom: h.bottom, top: m.top, visible: !!(hit && hit.closest(".dm-msg-menu")) };
  }, id);
  expect(hb.top, "popover is below the sticky header bar").toBeGreaterThanOrEqual(hb.headerBottom - 0.5);
  expect(hb.visible, "popover is not covered by another element").toBe(true);
}

async function openThread(page) {
  await page.goto("/messages.html?to=approved-bob");
  await expect(page.locator("#dm-thread-name")).toHaveText("Bob Approved");
  await expect(page.locator(".dm-messages .message")).toHaveCount(4);
}

for (const width of [390, 1280]) {
  test.describe("DM unsend @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 }, hasTouch: true });

    test("delete control is on own sent messages only, not on others' or 'Sending…'", async ({ page }) => {
      await stubFirebase(page, { pending: true });
      await openThread(page);
      await expect(own(page, "m2").locator(".dm-msg-more")).toHaveCount(1);
      await expect(own(page, "m2").locator(".dm-msg-more")).toHaveAttribute("aria-label", /delete your message/i);
      await expect(own(page, "m1").locator(".dm-msg-more")).toHaveCount(0);
      await expect(own(page, "m3").locator(".dm-msg-more")).toHaveCount(0);
      await expect(own(page, "m1")).not.toHaveClass(/dm-can-delete/);
      await expect(own(page, "m4")).toContainText("Sending…");
      await expect(own(page, "m4").locator(".dm-msg-more")).toHaveCount(0);
      await expect(page.locator(".dm-messages .dm-msg-more")).toHaveCount(1);
    });

    test("confirm then Delete removes the message and moves the preview back", async ({ page }) => {
      await stubFirebase(page);
      await openThread(page);
      // keyboard: focus the options button and press Enter
      await own(page, "m4").locator(".dm-msg-more").focus();
      await page.keyboard.press("Enter");
      const menuDelete = below(page, "m4").locator(".dm-msg-menu-delete");
      await expect(menuDelete).toBeVisible();
      await expect(menuDelete).toBeFocused();
      await checkPopover(page, "m4", width);
      await shot(page, "menu-open-v2", width);
      await menuDelete.click();
      const confirm = below(page, "m4").locator(".dm-msg-confirm");
      await expect(confirm).toBeVisible();
      await expect(confirm).toHaveAttribute("role", "alertdialog");
      await expect(confirm).toContainText("Delete this message for everyone?");
      await shot(page, "confirm-v2", width);
      await confirm.locator(".dm-msg-confirm-delete").click();
      await expect(own(page, "m4")).toHaveCount(0);
      await expect(page.locator(".dm-messages .message")).toHaveCount(3);
      expect(await page.evaluate(() => window.__deletes)).toEqual(["conversations/" + CID + "/messages/m4"]);
      // m4 was the newest message: preview moves back to m3
      await expect.poll(() => page.evaluate(() => window.__convUpdates.length)).toBe(1);
      const upd = await page.evaluate(() => window.__convUpdates[0]);
      expect(upd.path).toBe("conversations/" + CID);
      expect(upd.data.lastMessage).toBe("LOADTEST Great, see you then");
      expect(upd.data.lastSenderId).toBe("approved-bob");
      // Seen/Delivered now sits under my previous message (m2)
      await expect(page.locator("#dm-seen-indicator")).toHaveCount(1);
      await shot(page, "after-delete-v2", width);
      // list preview follows the remaining messages
      // Desktop split view (>= 900px): the list is already beside the thread, and the "Messages"
      // back link is visually hidden there (ux/dm-split-backlink), so read the preview in place.
      if (width < 900) await page.locator("#dm-thread-back").click();
      await expect(page.locator('.dm-conv[data-uid="approved-bob"] .dm-conv-last')).toHaveText("LOADTEST Great, see you then");
    });

    test("Cancel keeps the message; Escape closes the confirm", async ({ page }) => {
      await stubFirebase(page);
      await openThread(page);
      await own(page, "m2").locator(".dm-msg-more").click();
      await below(page, "m2").locator(".dm-msg-menu-delete").click();
      await below(page, "m2").locator(".dm-msg-confirm-cancel").click();
      await expect(own(page, "m2")).toBeVisible();
      await expect(below(page, "m2").locator(".dm-msg-confirm")).toHaveCount(0);
      await expect(own(page, "m2").locator(".dm-msg-more")).toBeFocused();
      await own(page, "m2").locator(".dm-msg-more").click();
      await below(page, "m2").locator(".dm-msg-menu-delete").click();
      await expect(below(page, "m2").locator(".dm-msg-confirm")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(below(page, "m2").locator(".dm-msg-confirm")).toHaveCount(0);
      await expect(page.locator(".dm-messages .message")).toHaveCount(4);
      expect(await page.evaluate(() => window.__deletes)).toEqual([]);
      // deleting an older own message leaves the preview alone
      await own(page, "m2").locator(".dm-msg-more").click();
      await below(page, "m2").locator(".dm-msg-menu-delete").click();
      await below(page, "m2").locator(".dm-msg-confirm-delete").click();
      await expect(own(page, "m2")).toHaveCount(0);
      expect(await page.evaluate(() => window.__convUpdates.length)).toBe(0);
    });

    test("a failed delete shows an inline error and keeps the message", async ({ page }) => {
      await stubFirebase(page, { failDelete: true });
      await openThread(page);
      await own(page, "m4").locator(".dm-msg-more").click();
      await below(page, "m4").locator(".dm-msg-menu-delete").click();
      await below(page, "m4").locator(".dm-msg-confirm-delete").click();
      const err = own(page, "m4").locator(".dm-msg-delete-error");
      await expect(err).toBeVisible();
      await expect(err).toHaveAttribute("role", "alert");
      await expect(err).toContainText("not deleted");
      await expect(own(page, "m4")).toContainText("LOADTEST Bringing the cookies");
      await expect(page.locator(".dm-messages .message")).toHaveCount(4);
      expect(await page.evaluate(() => window.__convUpdates.length)).toBe(0);
      await shot(page, "delete-failed-v2", width);
    });

    test("right-click (desktop) opens the Delete menu on own message only", async ({ page }) => {
      await stubFirebase(page);
      await openThread(page);
      await own(page, "m3").click({ button: "right" });
      await expect(page.locator(".dm-msg-menu")).toHaveCount(0);
      await own(page, "m4").click({ button: "right" });
      await expect(below(page, "m4").locator(".dm-msg-menu-delete")).toBeVisible();
    });

    {
      test("long-press on touch opens the Delete menu on own message only", async ({ page }) => {
        await stubFirebase(page);
        await openThread(page);
        const press = async (id, ms) => {
          const box = await own(page, id).locator(".dm-msg-text").boundingBox();
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          const cdp = await page.context().newCDPSession(page);
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
          await page.waitForTimeout(ms);
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await cdp.detach();
        };
        await press("m1", 800);
        await expect(page.locator(".dm-msg-menu")).toHaveCount(0);
        await press("m4", 150); // short tap does nothing
        await expect(page.locator(".dm-msg-menu")).toHaveCount(0);
        await press("m4", 800);
        await expect(below(page, "m4").locator(".dm-msg-menu-delete")).toBeVisible();
        await checkPopover(page, "m4", width);
        await shot(page, "long-press-menu-v2", width);
      });
    }
  });
}

for (const width of [390, 1280]) {
  test.describe("DM unsend popover near the composer @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 }, hasTouch: true });
    test("menu on the last message stays visible above the composer (flips above if needed)", async ({ page }) => {
      await stubFirebase(page);
      await openThread(page);
      // fill the thread so the last own message sits at the bottom of the scroll area
      await page.evaluate(() => {
        const box = document.getElementById("dm-messages");
        box.scrollTop = box.scrollHeight;
      });
      await own(page, "m4").locator(".dm-msg-more").click();
      const menu = below(page, "m4").locator(".dm-msg-menu");
      await expect(menu).toBeVisible();
      const r = await menu.boundingBox();
      const composer = await page.locator("#dm-composer").boundingBox();
      const thread = await page.locator("#dm-messages").boundingBox();
      expect(r.y + r.height).toBeLessThanOrEqual(composer.y + 1);
      expect(r.y).toBeGreaterThanOrEqual(thread.y - 1);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(width);
      await shot(page, "last-message-menu-v2", width);
      // confirm step still reachable
      await menu.locator(".dm-msg-menu-delete").click();
      await expect(below(page, "m4").locator(".dm-msg-confirm")).toBeVisible();
      const c = await below(page, "m4").locator(".dm-msg-confirm").boundingBox();
      expect(c.y + c.height).toBeLessThanOrEqual(composer.y + 1);
    });
  });
}

for (const width of [390, 1280]) {
  test.describe("DM unsend popover and the sticky header @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });
    test("popover on a message near the top stays below the header bar", async ({ page }) => {
      await stubFirebase(page);
      await openThread(page);
      await page.evaluate(() => { document.getElementById("dm-messages").scrollTop = 0; window.scrollTo(0, 0); });
      await own(page, "m2").locator(".dm-msg-more").click();
      await checkPopover(page, "m2", width);
      await shot(page, "top-message-menu-v2", width);
    });
  });
}
