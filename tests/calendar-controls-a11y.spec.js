// ux/calendar-controls-a11y: ministry filter buttons expose aria-pressed, and toggling a filter
// with the keyboard keeps focus on that filter instead of dropping it to <body>.
// Firebase is stubbed with fake LOADTEST data; nothing touches live Firebase.
const { test, expect } = require("@playwright/test");

const USERS = {
  "qa-leader": {
    name: "LOADTEST Leader", email: "leader@example.invalid", approved: true, role: "leader",
    leaderOf: ["Music Ministry"], ministries: ["Whole Church", "Music Ministry"],
  },
  "qa-m1": {
    name: "LOADTEST-feat-m1", email: "m1@example.invalid", approved: true, role: "member",
    ministries: ["Whole Church", "Music Ministry"],
  },
  "qa-m2": {
    name: "LOADTEST-feat-m2", email: "m2@example.invalid", approved: true, role: "member",
    ministries: ["Whole Church", "Music Ministry"],
  },
};
async function stubFirebase(page) {
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: [
        "(function () {",
        "var USERS = " + JSON.stringify(USERS) + ";",
        "var store = { users: Object.assign({}, USERS), events: {}, scheduleRequests: {}, musicGroups: {} };",
        "var listeners = {};",
        "window.__testStore = store;",
        "var seq = 0;",
        "function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }",
        "function notify(col) { (listeners[col] || []).slice().forEach(function (fn) { setTimeout(fn, 0); }); }",
        "function snapDoc(col, id, data) { return { id: id, ref: docRef(col, id), exists: !!data, data: function () { return clone(data); } }; }",
        "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
        "function applyPatch(cur, patch) {",
        "  var next = Object.assign({}, cur || {});",
        "  Object.keys(patch || {}).forEach(function (k) {",
        "    var v = patch[k];",
        "    if (v && v.__del) { delete next[k]; return; }",
        "    if (k.indexOf('.') !== -1) { var ps = k.split('.'); next[ps[0]] = Object.assign({}, next[ps[0]] || {}); next[ps[0]][ps[1]] = clone(v); return; }",
        "    next[k] = clone(v);",
        "  });",
        "  return next;",
        "}",
        "function docRef(col, id) {",
        "  id = id || (col + '_' + (++seq));",
        "  return {",
        "    id: id, _col: col,",
        "    get: function () { return Promise.resolve(snapDoc(col, id, (store[col] || {})[id] || null)); },",
        "    set: function (d, opts) { store[col] = store[col] || {}; store[col][id] = opts && opts.merge ? applyPatch(store[col][id], d) : clone(d); notify(col); return Promise.resolve(); },",
        "    update: function (d) { store[col] = store[col] || {}; store[col][id] = applyPatch(store[col][id], d); notify(col); return Promise.resolve(); },",
        "    delete: function () { if (store[col]) delete store[col][id]; notify(col); return Promise.resolve(); },",
        "    onSnapshot: function (a, b) {",
        "      var cb = typeof a === 'function' ? a : b;",
        "      var fn = function () { cb(snapDoc(col, id, (store[col] || {})[id] || null)); };",
        "      listeners[col] = listeners[col] || []; listeners[col].push(fn);",
        "      setTimeout(fn, 0);",
        "      return function () { listeners[col] = (listeners[col] || []).filter(function (x) { return x !== fn; }); };",
        "    },",
        "    collection: function (sub) { return query(sub); }",
        "  };",
        "}",
        "function query(col, filters) { filters = filters || [];",
        "  var q = {",
        "    where: function (f, op, v) { return query(col, filters.concat([[f, op, v]])); },",
        "    orderBy: function () { return q; }, limit: function () { return q; },",
        "    doc: function (id) { return docRef(col, id); },",
        "    add: function (d) { var id = col + '_' + (++seq); store[col] = store[col] || {}; store[col][id] = clone(d); notify(col); return Promise.resolve(docRef(col, id)); },",
        "    get: function () { return Promise.resolve(listSnap()); },",
        "    onSnapshot: function (a, b) {",
        "      var cb = typeof a === 'function' ? a : b;",
        "      var fn = function () { cb(listSnap()); };",
        "      listeners[col] = listeners[col] || []; listeners[col].push(fn);",
        "      setTimeout(fn, 0);",
        "      return function () { listeners[col] = (listeners[col] || []).filter(function (x) { return x !== fn; }); };",
        "    }",
        "  };",
        "  function listSnap() {",
        "    var m = store[col] || {};",
        "    var docs = Object.keys(m).map(function (k) { return snapDoc(col, k, m[k]); });",
        "    filters.forEach(function (f) { if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; }); });",
        "    return snapList(docs);",
        "  }",
        "  return q;",
        "}",
        "function firestore() {",
        "  return {",
        "    collection: function (n) { return query(n); },",
        "    settings: function () {},",
        "    batch: function () {",
        "      var ops = [];",
        "      return {",
        "        set: function (ref, d) { ops.push(['set', ref, d]); },",
        "        update: function (ref, d) { ops.push(['update', ref, d]); },",
        "        delete: function (ref) { ops.push(['delete', ref]); },",
        "        commit: function () { ops.forEach(function (o) { if (o[0] === 'set') o[1].set(o[2]); else if (o[0] === 'update') o[1].update(o[2]); else o[1].delete(); }); return Promise.resolve(); }",
        "      };",
        "    }",
        "  };",
        "}",
        "firestore.FieldValue = { serverTimestamp: function () { return new Date().toISOString(); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return { __del: true }; } };",
        "window.firebase = window.firebase || {};",
        "window.firebase.firestore = firestore;",
        "})();",
      ].join("\n"),
    })
  );
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () { var u = { uid: 'qa-leader', email: 'leader@example.invalid', displayName: 'LOADTEST Leader', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } }; window.firebase = window.firebase || {}; window.firebase.auth = function () { return { currentUser: u, onAuthStateChanged: function (cb) { setTimeout(function () { cb(u); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; }; })();",
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return { getDownloadURL: function () { return Promise.resolve(''); } }; } }; };" })
  );
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route(/fonts\.googleapis\.com/, (route) => route.fulfill({ contentType: "text/css", body: "" }));
}


function firstSundayOfCurrentMonth() {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), 1);
  while (d.getDay() !== 0) d.setDate(d.getDate() + 1);
  const fmt = (dt) =>
    dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
  const out = [];
  for (let i = 0; i < 5; i++) {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i * 7);
    out.push(fmt(c));
  }
  return out;
}

const chips = (page) => page.locator("#selectedPersonChip .person-chip");
const requests = (page) => page.evaluate(() => Object.values(window.__testStore.scheduleRequests).map((r) => ({ uid: r.assignedToUid, date: r.occurrenceDate || r.date, status: r.status })));

async function openCalendar(page) {
  await stubFirebase(page);
  await page.goto("/calendar.html");
  await page.locator("#event-date").waitFor({ state: "visible", timeout: 15_000 });
  await page.locator("#recur-freq").waitFor({ state: "visible", timeout: 15_000 });
  // Wait for async loadDirectory() so #personSearch always finds LOADTEST members deterministically.
  await expect.poll(async () => page.evaluate(() => typeof directory !== "undefined" && directory.length)).toBeGreaterThan(0);
}
async function pick(page, name) {
  await page.fill("#personSearch", name);
  await page.locator(".person-result-item[data-uid]", { hasText: name }).first().click();
}

const fs = require("fs");

const SHOTS = fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/ux-calendar-controls-a11y" : null;
if (SHOTS) { try { fs.mkdirSync(SHOTS, { recursive: true }); } catch (e) { /* skip */ } }

const tile = (page, name) => page.locator(`#filter-bar .option-tile[data-ministry="${name}"]`);
const focused = (page) => page.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, ministry: a.getAttribute("data-ministry"), pressed: a.getAttribute("aria-pressed") }; });

for (const width of [390, 1280]) {
  test.describe(`calendar ministry filters keyboard access @ ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("filters expose aria-pressed and keep keyboard focus after toggling", async ({ page }) => {
      await openCalendar(page);
      await expect(tile(page, "Whole Church")).toHaveAttribute("aria-pressed", "true");
      await expect(tile(page, "Music Ministry")).toHaveAttribute("aria-pressed", "false");

      // Turn Music Ministry on with Enter: focus stays on it and aria-pressed updates.
      await tile(page, "Music Ministry").focus();
      await page.keyboard.press("Enter");
      await expect(tile(page, "Music Ministry")).toHaveAttribute("aria-pressed", "true");
      await expect(tile(page, "Music Ministry")).toHaveClass(/active/);
      expect((await focused(page)).ministry).toBe("Music Ministry");
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/filter-on-${width}.png` });

      // Space turns it off again; focus still stays.
      await page.keyboard.press("Space");
      await expect(tile(page, "Music Ministry")).toHaveAttribute("aria-pressed", "false");
      expect((await focused(page)).ministry).toBe("Music Ministry");

      // Turning Whole Church off while it is the only filter keeps it on (existing fallback).
      await tile(page, "Whole Church").focus();
      await page.keyboard.press("Enter");
      await expect(tile(page, "Whole Church")).toHaveAttribute("aria-pressed", "true");
      expect((await focused(page)).ministry).toBe("Whole Church");

      // Tab moves on from the filter that was just toggled, not from the top of the page.
      await tile(page, "Music Ministry").focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      const after = await page.evaluate(() => { const tiles = [...document.querySelectorAll("#filter-bar .option-tile")]; const i = tiles.findIndex((t) => t.dataset.ministry === "Music Ministry"); const next = tiles[i + 1]; return { next: next ? next.dataset.ministry : null, active: document.activeElement === next || (next == null) }; });
      if (after.next) expect(after.active).toBe(true);
      else expect((await focused(page)).tag).not.toBe("BODY");
    });
  });
}
