// Gallery delete: a failed Storage file delete (e.g. HTTP 402 while Storage is
// unavailable) must be reported to the user and must keep the Firestore record.
// If the file is already gone (storage/object-not-found), the record is deleted.
// Firebase Auth/Firestore/Storage are stubbed in the browser; nothing touches
// the live Firebase project.
const { test, expect } = require("@playwright/test");

const ME = { name: "Jane Doe", email: "jane@example.invalid", approved: true, role: "member", ministries: ["Whole Church"] };
const USERS = { "qa-user": ME };
const PHOTOS = {
  p1: { url: "https://example.invalid/p1.jpg", storagePath: "church-photos/qa-user/p1.jpg", caption: "LOADTEST photo 1", event: "Sunday", uploadedBy: "Jane Doe", uploadedByUid: "qa-user" },
  p2: { url: "https://example.invalid/p2.jpg", storagePath: "church-photos/qa-user/p2.jpg", caption: "LOADTEST photo 2", event: "Sunday", uploadedBy: "Jane Doe", uploadedByUid: "qa-user" },
};

// fileDelete: "fail402" | "notfound" | "ok"
async function stubFirebase(page, fileDelete) {
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var USERS = " + JSON.stringify(USERS) + ";\n" +
        "var PHOTOS = " + JSON.stringify(PHOTOS) + ";\n" +
        [
          "window.__recordDeletes = [];",
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }",
          "function snapList(map) { var docs = Object.keys(map).map(function (k) { return snapDoc(k, map[k]); });",
          "  return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
          "function dataFor(name) { return name === 'users' ? USERS : name === 'photos' ? PHOTOS : {}; }",
          "function query(name) {",
          "  var q = {",
          "    where: function () { return q; }, orderBy: function () { return q; }, limit: function () { return q; },",
          "    doc: function (id) { return docRef(name, id); },",
          "    get: function () { return Promise.resolve(snapList(dataFor(name))); },",
          "    onSnapshot: function (cb) { setTimeout(function () { cb(snapList(dataFor(name))); }, 0); return function () {}; },",
          "    add: function () { return Promise.resolve({ id: 'x' }); }",
          "  };",
          "  return q;",
          "}",
          "function docRef(name, id) {",
          "  return {",
          "    id: id,",
          "    get: function () { return Promise.resolve(snapDoc(id, dataFor(name)[id])); },",
          "    set: function () { return Promise.resolve(); }, update: function () { return Promise.resolve(); },",
          "    delete: function () { window.__recordDeletes.push(name + '/' + id); if (name === 'photos') delete PHOTOS[id]; return Promise.resolve(); },",
          "    onSnapshot: function (cb) { setTimeout(function () { cb(snapDoc(id, dataFor(name)[id])); }, 0); return function () {}; },",
          "    collection: function (sub) { return query(sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {} }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return new Date(); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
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
        "  var user = { uid: 'qa-user', email: 'jane@example.invalid', displayName: 'Jane Doe', emailVerified: true };",
        "  function auth() { return {",
        "    currentUser: user,",
        "    onAuthStateChanged: function (cb) { setTimeout(function () { cb(user); }, 0); return function () {}; },",
        "    signOut: function () { return Promise.resolve(); }",
        "  }; }",
        "  window.firebase.auth = auth;",
        "})();",
      ].join("\n"),
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: [
        "(function () {",
        "  var mode = " + JSON.stringify(fileDelete) + ";",
        "  window.__fileDeletes = [];",
        "  window.firebase.storage = function () { return { ref: function (path) { return {",
        "    delete: function () {",
        "      window.__fileDeletes.push(path);",
        "      if (mode === 'fail402') { var e = new Error('Firebase Storage: An unknown error occurred (storage/unknown).'); e.code = 'storage/unknown'; e.status = 402; return Promise.reject(e); }",
        "      if (mode === 'notfound') { var n = new Error('Firebase Storage: Object not found (storage/object-not-found).'); n.code = 'storage/object-not-found'; return Promise.reject(n); }",
        "      return Promise.resolve();",
        "    },",
        "    getDownloadURL: function () { return Promise.resolve('https://example.invalid/x.jpg'); } }; } }; };",
        "})();",
      ].join("\n"),
    })
  );
  // Gallery thumbnails are irrelevant here; serve a tiny image.
  await page.route("https://example.invalid/**", (route) =>
    route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAHoDQAZoIYWQ==", "base64") })
  );
}

async function openFirstPhotoAndDelete(page) {
  await page.goto("/upload-photos.html?tab=gallery");
  await expect(page.locator(".gallery-item")).toHaveCount(2, { timeout: 15_000 });
  await page.locator(".gallery-item").first().click();
  await expect(page.locator("#lbDeleteBtn")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.locator("#lbDeleteBtn").click();
}

test.describe("Gallery delete failure reporting", () => {
  test("Storage file delete fails (402): friendly message, record kept, lightbox stays open", async ({ page }) => {
    await stubFirebase(page, "fail402");
    await openFirstPhotoAndDelete(page);
    await expect(page.locator("#toast")).toHaveText("Photo uploads are temporarily unavailable. Please try again later.");
    expect(await page.evaluate(() => window.__fileDeletes)).toEqual(["church-photos/qa-user/p1.jpg"]);
    expect(await page.evaluate(() => window.__recordDeletes)).toEqual([]);
    await expect(page.locator("#lightbox")).toHaveClass(/open/);
  });

  test("stored file already gone (object-not-found): record is deleted", async ({ page }) => {
    await stubFirebase(page, "notfound");
    await openFirstPhotoAndDelete(page);
    await expect(page.locator("#toast")).toHaveText("Photo deleted");
    expect(await page.evaluate(() => window.__recordDeletes)).toEqual(["photos/p1"]);
  });

  test("file delete succeeds: record is deleted and success is shown", async ({ page }) => {
    await stubFirebase(page, "ok");
    await openFirstPhotoAndDelete(page);
    await expect(page.locator("#toast")).toHaveText("Photo deleted");
    expect(await page.evaluate(() => window.__fileDeletes)).toEqual(["church-photos/qa-user/p1.jpg"]);
    expect(await page.evaluate(() => window.__recordDeletes)).toEqual(["photos/p1"]);
  });
});
