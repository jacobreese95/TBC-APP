// iOS Safari date/time inputs: on iPhone the Birthday (input type=date) field on the admin
// "Member info" form rendered wider and taller than the text inputs, with its value centered.
// In WebKit at phone width (390px), every date/time input should now match the text input
// beside it in width and height (within 2px), be left-aligned, and stay inside the viewport.
// Firebase is fully stubbed with fake LOADTEST data; nothing touches live Firebase.
const { test, expect, webkit } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const SHOTS = process.env.IOS_DATE_SHOTS || null; // optional screenshot folder (dev box only)
const TOLERANCE = 2;

const USERS = {
  "qa-admin": { name: "LOADTEST Admin", email: "admin@example.invalid", approved: true, role: "admin", ministries: ["Whole Church"] },
  "qa-member": { name: "LOADTEST Member", email: "member@example.invalid", approved: true, role: "member", ministries: ["Whole Church"], birthday: "1990-03-04", churchJoinedYear: 2012, phone: "3165550100", address: "LOADTEST 1 Main St" },
};

async function stubFirebase(page) {
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var USERS = " + JSON.stringify(USERS) + ";\n" +
        [
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
          "function query(name, filters) { filters = filters || [];",
          "  var q = {",
          "    where: function (f, op, v) { return query(name, filters.concat([[f, op, v]])); }, orderBy: function () { return q; }, limit: function () { return q; },",
          "    doc: function (id) { return docRef(name, id); },",
          "    get: function () { return Promise.resolve(listSnap()); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(listSnap()); }, 0); return function () {}; },",
          "    add: function () { return Promise.resolve({ id: 'x' }); }",
          "  };",
          "  function listSnap() {",
          "    if (name !== 'users') return snapList([]);",
          "    var docs = Object.keys(USERS).map(function (k) { return snapDoc(k, USERS[k]); });",
          "    filters.forEach(function (f) { if (f[1] === '==') docs = docs.filter(function (d) { return d.data()[f[0]] === f[2]; }); });",
          "    return snapList(docs);",
          "  }",
          "  return q;",
          "}",
          "function docRef(name, id) {",
          "  return {",
          "    id: id,",
          "    get: function () { return Promise.resolve(snapDoc(id, name === 'users' ? USERS[id] : null)); },",
          "    set: function () { return Promise.resolve(); }, update: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(snapDoc(id, name === 'users' ? USERS[id] : null)); }, 0); return function () {}; },",
          "    collection: function (sub) { return query(sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {} }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return new Date(); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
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
        "  var u = " + JSON.stringify(USERS["qa-admin"]) + ";",
        "  var user = { uid: 'qa-admin', email: u.email, displayName: u.name, emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } };",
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
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.storage = function () { return { ref: function () { return { getDownloadURL: function () { return Promise.resolve(''); } }; } }; };" })
  );
  await page.route("**/firebase-messaging-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.messaging = function () { return { onMessage: function () {} }; }; window.firebase.messaging.isSupported = function () { return Promise.resolve(false); };" })
  );
  await page.route("**/api/push/**", (route) => route.fulfill({ contentType: "application/json", body: '{"ok":true,"configured":false}' }));
  await page.addInitScript(() => {
    if (navigator.serviceWorker) navigator.serviceWorker.register = function () { return Promise.resolve({ scope: "stub" }); };
  });
}

async function box(page, selector) {
  const loc = page.locator(selector).first();
  await expect(loc).toBeVisible();
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { w: r.width, h: r.height, right: r.right, left: r.left, align: cs.textAlign, appearance: cs.webkitAppearance || cs.appearance };
  });
}

function expectSameSize(actual, ref, label) {
  expect(Math.abs(actual.w - ref.w), label + " width " + actual.w + " vs " + ref.w).toBeLessThanOrEqual(TOLERANCE);
  expect(Math.abs(actual.h - ref.h), label + " height " + actual.h + " vs " + ref.h).toBeLessThanOrEqual(TOLERANCE);
  expect(["left", "start"], label + " text-align " + actual.align).toContain(actual.align);
  expect(actual.right, label + " fits in 390px viewport").toBeLessThanOrEqual(390);
}

async function shot(page, name, target) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await (target ? page.locator(target) : page).screenshot({ path: path.join(SHOTS, name + ".png") });
}

test.describe("iOS date/time input sizing (WebKit, 390px)", () => {
  let browser;
  test.beforeAll(async () => { browser = await webkit.launch(); });
  test.afterAll(async () => { if (browser) await browser.close(); });

  async function phonePage() {
    const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const page = await ctx.newPage();
    await stubFirebase(page);
    return page;
  }

  test("admin Member info: Birthday matches the Name input", async () => {
    const page = await phonePage();
    await page.goto("/admin.html");
    await page.locator("#birthday-qa-member").waitFor({ timeout: 15_000 });
    const name = await box(page, "#name-qa-member");
    expectSameSize(await box(page, "#birthday-qa-member"), name, "admin Birthday");
    await shot(page, "test-admin-member-info-390", "#birthday-qa-member >> xpath=ancestor::div[contains(@class,'profile-fields')]");
    await page.context().close();
  });

  test("profile edit: Birthday matches the Name input", async () => {
    const page = await phonePage();
    await page.goto("/profile.html");
    await page.locator("#birthday").waitFor({ timeout: 15_000 });
    expectSameSize(await box(page, "#birthday"), await box(page, "#name"), "profile Birthday");
    await page.context().close();
  });

  test("sign up: Birthday matches the Name input", async () => {
    const page = await phonePage();
    await page.goto("/signup.html");
    await page.locator("#birthday").waitFor({ timeout: 15_000 });
    expectSameSize(await box(page, "#birthday"), await box(page, "#name"), "signup Birthday");
    await page.context().close();
  });

  test("event form: Date, Time and Repeat-until match the Title input", async () => {
    const page = await phonePage();
    await page.goto("/calendar.html");
    await page.locator("#event-date").waitFor({ state: "visible", timeout: 15_000 });
    const title = await box(page, "#event-title");
    expectSameSize(await box(page, "#event-date"), title, "event Date");
    expectSameSize(await box(page, "#event-time"), title, "event Time");
    await page.selectOption("#recur-freq", "weekly");
    await page.selectOption("#recur-end", "until");
    const until = await box(page, "#recur-until");
    expect(Math.abs(until.h - title.h), "repeat until height " + until.h + " vs " + title.h).toBeLessThanOrEqual(TOLERANCE);
    expect(["left", "start"]).toContain(until.align);
    expect(until.right).toBeLessThanOrEqual(390);
    // The until field stays hidden while "Ends" is not "On date".
    await page.selectOption("#recur-end", "never");
    await expect(page.locator("#recur-until")).toBeHidden();
    await page.selectOption("#recur-end", "until");
    await shot(page, "test-event-form-390", "#add-event-section");
    await page.context().close();
  });
});
