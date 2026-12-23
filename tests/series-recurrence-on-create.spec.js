// fix/series-recurrence-on-create: creating a recurring series in every ministry path
// (Whole Church plain, Music Ministry, Media, Nursery, Sentry) writes recurrence, recurEnd,
// exceptions and public atomically on the initial events.add(...) call, and the calendar
// expands all occurrences in the visible month.
// Firebase is stubbed with fake LOADTEST data; nothing touches live Firebase.
const { test, expect } = require("@playwright/test");

const USERS = {
  "qa-admin": {
    name: "LOADTEST Admin", email: "admin@example.invalid", approved: true, role: "admin",
    ministries: ["Whole Church", "Music Ministry", "Media", "Nursery", "Sentry"],
  },
  "qa-m1": { name: "LOADTEST-feat-m1", email: "m1@example.invalid", approved: true, role: "member", ministries: ["Whole Church", "Music Ministry"] },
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
        "window.__eventAddPayloads = [];",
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
        "    add: function (d) { var id = col + '_' + (++seq); if (col === 'events') window.__eventAddPayloads.push(clone(d)); store[col] = store[col] || {}; store[col][id] = clone(d); notify(col); return Promise.resolve(docRef(col, id)); },",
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
      body: "(function () { var u = { uid: 'qa-admin', email: 'admin@example.invalid', displayName: 'LOADTEST Admin', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } }; window.firebase = window.firebase || {}; window.firebase.auth = function () { return { currentUser: u, onAuthStateChanged: function (cb) { setTimeout(function () { cb(u); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; }; })();",
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return { getDownloadURL: function () { return Promise.resolve(''); } }; } }; };" })
  );
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route(/fonts\.googleapis\.com/, (route) => route.fulfill({ contentType: "text/css", body: "" }));
}



function firstThreeSundaysInMonth() {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), 1);
  while (d.getDay() !== 0) d.setDate(d.getDate() + 1);
  const fmt = (dt) =>
    dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
  return [0, 7, 14].map((offset) => fmt(new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset)));
}

async function openCalendar(page) {
  page.on("dialog", (d) => d.accept());
  await stubFirebase(page);
  await page.goto("/calendar.html");
  await page.locator("#event-date").waitFor({ state: "visible", timeout: 15_000 });
  await page.locator("#recur-freq").waitFor({ state: "visible", timeout: 15_000 });
  await expect.poll(async () => page.evaluate(() => typeof directory !== "undefined" && directory.length > 0 && !!document.getElementById("mediaRole0Search") && !!document.getElementById("nurseryRole0Search") && !!document.getElementById("sentryRole0Search"))).toBe(true);
}

async function setWeekly3(page, startDate) {
  await page.fill("#event-date", startDate);
  await page.selectOption("#recur-freq", "weekly");
  await page.locator('#recur-weekdays button[data-day="0"]').click();
  await page.selectOption("#recur-end", "count");
  await page.fill("#recur-count", "3");
}

async function assertAtomicRecurrenceAndExpansion(page, sundays, expectedReqCount) {
  await expect.poll(async () => page.evaluate(() => window.__eventAddPayloads.length)).toBe(1);
  const payload = await page.evaluate(() => window.__eventAddPayloads[0]);
  expect(payload.recurrence).toMatchObject({ freq: "weekly", interval: 1, byWeekday: [0], count: 3 });
  expect(payload.recurEnd).toBe(sundays[2]);
  expect(payload.exceptions).toEqual({});
  expect(typeof payload.public).toBe("boolean");

  if (expectedReqCount > 0) {
    await expect.poll(async () => page.evaluate(() => Object.keys(window.__testStore.scheduleRequests).length)).toBe(expectedReqCount);
  }

  // All 3 occurrences in the current month must appear in expanded allEvents.
  await expect.poll(async () =>
    page.evaluate(() => (typeof allEvents !== "undefined" ? allEvents.map((e) => e.occurrenceDate || e.date).sort() : []))
  ).toEqual(sundays);
}

test("Whole Church (plain): create writes recurrence atomically on first add and shows all occurrences", async ({ page }) => {
  const sundays = firstThreeSundaysInMonth();
  await openCalendar(page);
  await page.selectOption("#event-ministry", "Whole Church");
  await page.fill("#event-title", "LOADTEST Plain Weekly");
  await setWeekly3(page, sundays[0]);
  await page.click("#saveEventBtn");
  await assertAtomicRecurrenceAndExpansion(page, sundays, 0);
});

test("Music Ministry: create writes recurrence atomically on first add and shows all occurrences", async ({ page }) => {
  const sundays = firstThreeSundaysInMonth();
  await openCalendar(page);
  await page.selectOption("#event-ministry", "Music Ministry");
  await page.fill("#personSearch", "LOADTEST-feat-m1");
  await page.locator(".person-result-item", { hasText: "LOADTEST-feat-m1" }).first().click();
  await setWeekly3(page, sundays[0]);
  await page.click("#saveEventBtn");
  await assertAtomicRecurrenceAndExpansion(page, sundays, 3);
});

for (const m of [
  { name: "Media", prefix: "media" },
  { name: "Nursery", prefix: "nursery" },
  { name: "Sentry", prefix: "sentry" },
]) {
  test(m.name + ": create writes recurrence atomically on first add and shows all occurrences", async ({ page }) => {
    const sundays = firstThreeSundaysInMonth();
    await openCalendar(page);
    await page.selectOption("#event-ministry", m.name);
    await page.locator("#" + m.prefix + "Role0Search").fill("LOADTEST-feat-m1");
    await page.locator("#" + m.prefix + "Role0Results .person-result-item", { hasText: "LOADTEST-feat-m1" }).first().dispatchEvent("mousedown");
    await expect(page.locator("#" + m.prefix + "Role0Chip")).toContainText("LOADTEST-feat-m1");
    await setWeekly3(page, sundays[0]);
    await page.click("#saveEventBtn");
    await assertAtomicRecurrenceAndExpansion(page, sundays, 3);
  });
}
