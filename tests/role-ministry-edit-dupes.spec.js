// fix/role-ministry-edit-dupes: editing a Media / Nursery / Sentry event (single or whole series)
// updates the existing event instead of creating a duplicate, and syncs scheduleRequests without
// touching unchanged people's requests or responses.
// Firebase is stubbed with fake LOADTEST data; nothing touches live Firebase.
const { test, expect } = require("@playwright/test");

const USERS = {
  "qa-admin": {
    name: "LOADTEST Admin", email: "admin@example.invalid", approved: true, role: "admin",
    ministries: ["Whole Church", "Media", "Nursery", "Sentry"],
  },
  "qa-m1": { name: "LOADTEST-feat-m1", email: "m1@example.invalid", approved: true, role: "member", ministries: ["Whole Church"] },
  "qa-m2": { name: "LOADTEST-feat-m2", email: "m2@example.invalid", approved: true, role: "member", ministries: ["Whole Church"] },
  "qa-m3": { name: "LOADTEST-feat-m3", email: "m3@example.invalid", approved: true, role: "member", ministries: ["Whole Church"] },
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
      body: "(function () { var u = { uid: 'qa-admin', email: 'admin@example.invalid', displayName: 'LOADTEST Admin', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } }; window.firebase = window.firebase || {}; window.firebase.auth = function () { return { currentUser: u, onAuthStateChanged: function (cb) { setTimeout(function () { cb(u); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; }; })();",
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return { getDownloadURL: function () { return Promise.resolve(''); } }; } }; };" })
  );
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route(/fonts\.googleapis\.com/, (route) => route.fulfill({ contentType: "text/css", body: "" }));
}


const MINISTRIES = [
  { name: "Media", prefix: "media" },
  { name: "Nursery", prefix: "nursery" },
  { name: "Sentry", prefix: "sentry" },
];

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

async function openCalendar(page) {
  await stubFirebase(page);
  await page.goto("/calendar.html");
  await page.locator("#event-date").waitFor({ state: "attached", timeout: 15_000 });
  await page.locator("#recur-freq").waitFor({ state: "attached", timeout: 15_000 });
  await page.waitForTimeout(800);
  await expect(page.locator("#add-event-section")).toBeVisible();
}

async function setRole(page, prefix, idx, name) {
  const input = page.locator("#" + prefix + "Role" + idx + "Search");
  await input.fill(name);
  await page.locator("#" + prefix + "Role" + idx + "Results .person-result-item", { hasText: name }).first().dispatchEvent("mousedown");
  await expect(page.locator("#" + prefix + "Role" + idx + "Chip")).toContainText(name);
}
async function clearRole(page, prefix, idx) {
  await page.locator("#" + prefix + "Role" + idx + "Chip button").click();
  await expect(page.locator("#" + prefix + "Role" + idx + "Chip")).not.toContainText("LOADTEST");
}

const events = (page) => page.evaluate(() => Object.entries(window.__testStore.events).map(([id, e]) => ({ id, ...e })));
const reqs = (page) =>
  page.evaluate(() =>
    Object.entries(window.__testStore.scheduleRequests)
      .map(([id, r]) => ({ id, role: r.role || "", uid: r.assignedToUid, date: r.occurrenceDate || r.date, status: r.status, respondedAt: r.respondedAt || null }))
      .sort((a, b) => (a.date + a.role).localeCompare(b.date + b.role))
  );

async function startEdit(page, id, scope) {
  await page.evaluate((eid) => window.startEditEvent(eid), id);
  if (scope) await page.locator('button[data-scope="' + scope + '"]').dispatchEvent("click");
  await expect(page.locator("#cancelEditBtn")).toBeVisible();
}
async function saveEdit(page) {
  await page.click("#saveEventBtn");
  await expect(page.locator("#cancelEditBtn")).toBeHidden();
  await page.waitForTimeout(500);
}

for (const m of MINISTRIES) {
  test(m.name + ": single event edit keeps one event, no-change save keeps requests/responses, role swap swaps only that request", async ({ page }) => {
    const day = firstSundayOfCurrentMonth()[1];
    page.on("dialog", (d) => d.accept());
    await openCalendar(page);
    await page.selectOption("#event-ministry", m.name);
    await page.fill("#event-date", day);
    await setRole(page, m.prefix, 0, "LOADTEST-feat-m1");
    await setRole(page, m.prefix, 1, "LOADTEST-feat-m2");
    await page.click("#saveEventBtn");
    await expect.poll(async () => (await reqs(page)).length).toBe(2);
    expect((await events(page)).length).toBe(1);
    const evId = (await events(page))[0].id;

    // m1 responds "available" (stubbed response).
    await page.evaluate(() => {
      const s = window.__testStore.scheduleRequests;
      Object.keys(s).forEach((k) => { if (s[k].assignedToUid === "qa-m1") { s[k].status = "available"; s[k].respondedAt = "2026-12-23T00:00:00Z"; } });
    });
    const before = await reqs(page);

    // Edit: role slots pre-filled.
    await startEdit(page, evId);
    await expect(page.locator("#" + m.prefix + "Role0Chip")).toContainText("LOADTEST-feat-m1");
    await expect(page.locator("#" + m.prefix + "Role1Chip")).toContainText("LOADTEST-feat-m2");
    // No-change save.
    await saveEdit(page);
    expect((await events(page)).length).toBe(1);
    expect(await reqs(page)).toEqual(before);

    // Role swap: slot 1 m2 -> m3. Only that request changes.
    await startEdit(page, evId);
    await clearRole(page, m.prefix, 1);
    await setRole(page, m.prefix, 1, "LOADTEST-feat-m3");
    await saveEdit(page);
    const evs = await events(page);
    expect(evs.length).toBe(1);
    expect(evs[0].id).toBe(evId);
    const after = await reqs(page);
    expect(after.length).toBe(2);
    const m1Before = before.find((r) => r.uid === "qa-m1");
    expect(after.find((r) => r.uid === "qa-m1")).toEqual(m1Before);
    expect(after.some((r) => r.uid === "qa-m2")).toBe(false);
    const m3 = after.find((r) => r.uid === "qa-m3");
    expect(m3).toBeTruthy();
    expect(m3.role).toBe(before.find((r) => r.uid === "qa-m2").role);
    expect(m3.status).toBe("pending");
    expect(evs[0].assignedUids.slice().sort()).toEqual(["qa-m1", "qa-m3"]);
  });

  test(m.name + ": whole-series edits keep one event and one request per role per date", async ({ page }) => {
    const sundays = firstSundayOfCurrentMonth();
    page.on("dialog", (d) => d.accept());
    await openCalendar(page);
    await page.selectOption("#event-ministry", m.name);
    await page.fill("#event-date", sundays[0]);
    await setRole(page, m.prefix, 0, "LOADTEST-feat-m1");
    await setRole(page, m.prefix, 1, "LOADTEST-feat-m2");
    await page.selectOption("#recur-freq", "weekly");
    await page.locator('#recur-weekdays button[data-day="0"]').click();
    await page.selectOption("#recur-end", "count");
    await page.fill("#recur-count", "3");
    await page.click("#saveEventBtn");
    await expect.poll(async () => (await reqs(page)).length).toBe(6);
    expect((await events(page)).length).toBe(1);
    const sid = (await events(page))[0].id;
    await expect.poll(async () => page.evaluate((id) => allEvents.some((e) => e.id === id), sid + "@" + sundays[0])).toBe(true);

    for (let i = 0; i < 2; i++) {
      await startEdit(page, sid + "@" + sundays[0], "series");
      await expect(page.locator("#" + m.prefix + "Role0Chip")).toContainText("LOADTEST-feat-m1");
      await saveEdit(page);
      expect((await events(page)).length).toBe(1);
      const rs = await reqs(page);
      expect(rs.length).toBe(6);
      for (const d of sundays.slice(0, 3)) expect(rs.filter((r) => r.date === d).map((r) => r.uid).sort()).toEqual(["qa-m1", "qa-m2"]);
    }

    // Series role swap: m2 -> m3 on every date, m1 untouched.
    await startEdit(page, sid + "@" + sundays[0], "series");
    await clearRole(page, m.prefix, 1);
    await setRole(page, m.prefix, 1, "LOADTEST-feat-m3");
    await saveEdit(page);
    expect((await events(page)).length).toBe(1);
    const rs = await reqs(page);
    expect(rs.length).toBe(6);
    for (const d of sundays.slice(0, 3)) expect(rs.filter((r) => r.date === d).map((r) => r.uid).sort()).toEqual(["qa-m1", "qa-m3"]);

    // Extend to 4 occurrences: the new date copies the current roles once.
    await expect.poll(async () => page.evaluate((id) => allEvents.some((e) => e.id === id), sid + "@" + sundays[0])).toBe(true);
    await startEdit(page, sid + "@" + sundays[0], "series");
    await page.fill("#recur-count", "4");
    await saveEdit(page);
    expect((await events(page)).length).toBe(1);
    const rs2 = await reqs(page);
    expect(rs2.length).toBe(8);
    for (const d of sundays.slice(0, 4)) expect(rs2.filter((r) => r.date === d).map((r) => r.uid).sort()).toEqual(["qa-m1", "qa-m3"]);
  });
}
