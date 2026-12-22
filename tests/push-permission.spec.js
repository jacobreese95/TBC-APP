// Push notifications: the browser must never be asked for notification permission on page
// load; only tapping "Enable push notifications" on the profile asks. Firebase is stubbed,
// the messaging SDK is stubbed, and Notification.requestPermission is replaced, so nothing
// touches live Firebase and no real permission prompt appears.
const { test, expect } = require("@playwright/test");

const ME = { name: "Jane Doe", email: "jane@example.invalid", approved: true, role: "member", ministries: ["Whole Church"] };

async function stubFirebase(page, profile) {
  await page.context().grantPermissions(["notifications"]); // headless default is "denied"; the request itself is still counted below
  const USERS = { "qa-user": profile };
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var USERS = " + JSON.stringify(USERS) + ";\n" +
        "window.__tokenWrites = [];\n" +
        [
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }",
          "function snapList(map) { var docs = Object.keys(map).map(function (k) { return snapDoc(k, map[k]); });",
          "  return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
          "function query(name, p) { p = p || name;",
          "  var q = {",
          "    where: function () { return q; }, orderBy: function () { return q; }, limit: function () { return q; },",
          "    doc: function (id) { return docRef(name, id, p + '/' + id); },",
          "    get: function () { return Promise.resolve(snapList(name === 'users' ? USERS : {})); },",
          "    onSnapshot: function (cb) { setTimeout(function () { cb(snapList(name === 'users' ? USERS : {})); }, 0); return function () {}; },",
          "    add: function () { return Promise.resolve({ id: 'x' }); }",
          "  };",
          "  return q;",
          "}",
          "function docRef(name, id, p) { p = p || name + '/' + id;",
          "  return {",
          "    id: id,",
          "    get: function () { return Promise.resolve(snapDoc(id, name === 'users' ? USERS[id] : null)); },",
          "    set: function (data) { if (p.indexOf('/fcmTokens/') !== -1) window.__tokenWrites.push({ path: p, data: data }); return Promise.resolve(); },",
          "    update: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
          "    onSnapshot: function (cb) { setTimeout(function () { cb(snapDoc(id, name === 'users' ? USERS[id] : null)); }, 0); return function () {}; },",
          "    collection: function (sub) { return query(sub, p + '/' + sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {} }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return 'TS'; }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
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
  await page.route("**/firebase-messaging-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: [
        "(function () {",
        "  window.__getTokenCalls = [];",
        "  window.firebase.messaging = function () { return {",
        "    getToken: function (opts) { window.__getTokenCalls.push(opts && opts.vapidKey); return Promise.resolve('stub-fcm-token'); },",
        "    deleteToken: function () { return Promise.resolve(true); },",
        "    onMessage: function () {} }; };",
        "  window.firebase.messaging.isSupported = function () { return Promise.resolve(true); };",
        "})();",
      ].join("\n"),
    })
  );
  // Count permission requests; answer "granted" without showing a prompt.
  await page.addInitScript(() => {
    window.__permRequests = 0;
    if (window.Notification) {
      // Headless Chromium reports "denied"; pretend the user has not decided yet.
      Object.defineProperty(window.Notification, "permission", { configurable: true, get: () => (window.__permRequests ? "granted" : "default") });
      window.Notification.requestPermission = function () { window.__permRequests++; return Promise.resolve("granted"); };
    }
    if (navigator.serviceWorker) {
      navigator.serviceWorker.register = function () { return Promise.resolve({ scope: "stub" }); };
    }
  });
}

test("profile: no notification prompt on load; Enable button asks and stores the token", async ({ page }) => {
  await stubFirebase(page, ME);
  await page.goto("/profile.html");
  const box = page.locator("#push-settings");
  await expect(box).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__permRequests)).toBe(0);

  const enable = page.locator("#push-enable");
  await expect(enable).toBeVisible();
  await enable.click();
  await expect.poll(() => page.evaluate(() => window.__permRequests)).toBe(1);
  await expect(box).toHaveAttribute("data-state", "enabled");

  const vapid = await page.evaluate(() => window.__getTokenCalls);
  expect(vapid.length).toBe(1);
  expect(vapid[0]).toMatch(/^BJqC16qs-/);
  const writes = await page.evaluate(() => window.__tokenWrites);
  expect(writes.length).toBe(1);
  expect(writes[0].path).toMatch(/^users\/qa-user\/fcmTokens\//);
  for (const k of ["token", "userAgent", "createdAt", "lastSeen"]) expect(writes[0].data).toHaveProperty(k);

  await page.locator("#push-disable").click();
  await expect(box).toHaveAttribute("data-state", "off");
  expect(await page.evaluate(() => localStorage.getItem("tbc-push-token"))).toBeNull();
});

test("calendar and home: loading never asks for notification permission", async ({ page }) => {
  await stubFirebase(page, ME);
  for (const p of ["/calendar.html", "/index.html"]) {
    await page.goto(p);
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => window.__permRequests), p).toBe(0);
  }
});

test("pending user: push cannot be enabled and no token is stored", async ({ page }) => {
  await stubFirebase(page, Object.assign({}, ME, { approved: false }));
  await page.goto("/pending.html");
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__permRequests)).toBe(0);
  const result = await page.evaluate(() => window.TBCPush ? window.TBCPush.enable().then(() => "ok", (e) => e.message) : "no TBCPush");
  expect(result).toMatch(/approved/);
  expect(await page.evaluate(() => window.__tokenWrites.length)).toBe(0);
});
