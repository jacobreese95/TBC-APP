// fix/recurring-series-dupes: creating, re-saving and extending a recurring series in
// calendar.html must never multiply scheduleRequests copies.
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
};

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

test("creating, re-saving and extending a recurring series produces exactly 1 scheduleRequest per date", async ({ page }) => {
  const sundays = firstSundayOfCurrentMonth();
  await stubFirebase(page);
  await page.goto("/calendar.html");
  await page.locator("#event-date").waitFor({ state: "visible", timeout: 15_000 });
  await page.locator("#recur-freq").waitFor({ state: "visible", timeout: 15_000 });
  // Wait for async loadDirectory() so #personSearch always finds LOADTEST-feat-m1 deterministically.
  await expect.poll(async () => page.evaluate(() => typeof directory !== "undefined" && directory.length)).toBeGreaterThan(0);

  // Create a weekly recurring Music Ministry event (4 occurrences starting on the first Sunday).
  await page.selectOption("#event-ministry", "Music Ministry");
  await page.fill("#event-date", sundays[0]);
  await page.fill("#personSearch", "LOADTEST-feat-m1");
  await page.locator(".person-result-item", { hasText: "LOADTEST-feat-m1" }).first().click();
  await page.selectOption("#recur-freq", "weekly");
  await page.locator('#recur-weekdays button[data-day="0"]').click();
  await page.selectOption("#recur-end", "count");
  await page.fill("#recur-count", "4");
  await page.click("#saveEventBtn");

  await expect.poll(async () => page.evaluate(() => Object.keys(window.__testStore.scheduleRequests).length)).toBe(4);
  await expect(page.locator("#recur-freq")).toHaveValue("none");
  const first = await page.evaluate(() => ({
    events: Object.keys(window.__testStore.events).length,
    dates: Object.values(window.__testStore.scheduleRequests).map((r) => r.occurrenceDate || r.date).sort(),
    seriesId: Object.keys(window.__testStore.events)[0],
  }));
  expect(first.events).toBe(1);
  expect(first.dates).toEqual(sundays.slice(0, 4));

  // Wait for the newly created recurring series to appear in expanded calendar instances.
  await expect.poll(async () =>
    page.evaluate((id) => typeof allEvents !== "undefined" && allEvents.some((e) => e.id === id), first.seriesId + "@" + sundays[0])
  ).toBe(true);

  // Edit and re-save the whole series 3 times with the same rule: still 4 requests (1 per date).
  for (let i = 0; i < 3; i++) {
    await page.evaluate((id) => {
      window.startEditEvent(id);
    }, first.seriesId + "@" + sundays[0]);
    await page.locator('button[data-scope="series"]').click();
    await expect(page.locator("#cancelEditBtn")).toBeVisible();
    await expect(page.locator("#selectedPersonChip")).toContainText("LOADTEST-feat-m1");
    await page.click("#saveEventBtn");
    await expect(page.locator("#cancelEditBtn")).toBeHidden();
    // Wait for installAddEvent's post-save loadEvents() + resetForm() to finish before next edit.
    await expect(page.locator("#recur-freq")).toHaveValue("none");
  }
  const afterResaves = await page.evaluate(() => ({
    events: Object.keys(window.__testStore.events).length,
    dates: Object.values(window.__testStore.scheduleRequests).map((r) => r.occurrenceDate || r.date).sort(),
  }));
  expect(afterResaves.events).toBe(1);
  expect(afterResaves.dates).toEqual(sundays.slice(0, 4));

  // Extend the series from 4 to 5 occurrences: only the 5th date is added (5 total, no dupes).
  await page.evaluate((id) => {
    window.startEditEvent(id);
  }, first.seriesId + "@" + sundays[0]);
  await page.locator('button[data-scope="series"]').click();
  await expect(page.locator("#cancelEditBtn")).toBeVisible();
  await expect(page.locator("#selectedPersonChip")).toContainText("LOADTEST-feat-m1");
  await page.fill("#recur-count", "5");
  await page.click("#saveEventBtn");
  await expect(page.locator("#cancelEditBtn")).toBeHidden();
  await expect(page.locator("#recur-freq")).toHaveValue("none");

  await expect.poll(async () => page.evaluate(() => Object.keys(window.__testStore.scheduleRequests).length)).toBe(5);
  const afterExtend = await page.evaluate(() => ({
    events: Object.keys(window.__testStore.events).length,
    dates: Object.values(window.__testStore.scheduleRequests).map((r) => r.occurrenceDate || r.date).sort(),
  }));
  expect(afterExtend.events).toBe(1);
  expect(afterExtend.dates).toEqual(sundays.slice(0, 5));
});
