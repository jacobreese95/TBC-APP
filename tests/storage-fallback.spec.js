// Storage outage fallback: when Firebase Storage fails (e.g. HTTP 402 because
// billing is closed), broken avatars become initials circles and broken gallery
// photos become neutral placeholders, with no broken-image icons.
// Firebase Auth/Firestore are stubbed in the browser, so this test never touches
// the live Firebase project and needs no sign-in.
const { test, expect } = require("@playwright/test");

const STORAGE = "https://firebasestorage.googleapis.com/v0/b/tbc-app-60125.firebasestorage.app/o/";
const avatarUrl = (n) => STORAGE + "profile-pics%2F" + n + "%2Favatar.jpg?alt=media&token=t";
const photoUrl = (n) => STORAGE + "church-photos%2F" + n + ".jpg?alt=media&token=t";

const ME = { name: "Jane Doe", email: "jane@example.invalid", approved: true, role: "member", photoURL: avatarUrl("u-jane"), ministries: ["Whole Church"] };
const USERS = {
  "qa-user": ME,
  "u-bob": { name: "Bob Smith", email: "bob@example.invalid", approved: true, role: "member", photoURL: avatarUrl("u-bob"), ministries: ["Whole Church"] },
  "u-nopic": { name: "Mary Ann Jones", email: "mary@example.invalid", approved: true, role: "member", ministries: ["Whole Church"] },
};
const PHOTOS = {
  p1: { url: photoUrl("p1"), caption: "LOADTEST photo 1", event: "Sunday", uploadedBy: "LOADTEST" },
  p2: { url: photoUrl("p2"), caption: "LOADTEST photo 2", event: "Sunday", uploadedBy: "LOADTEST" },
};

async function stubFirebase(page) {
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var USERS = " + JSON.stringify(USERS) + ";\n" +
        "var PHOTOS = " + JSON.stringify(PHOTOS) + ";\n" +
        [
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
          "    set: function () { return Promise.resolve(); }, update: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
          "    onSnapshot: function (cb) { setTimeout(function () { cb(snapDoc(id, dataFor(name)[id])); }, 0); return function () {}; },",
          "    collection: function (sub) { return query(sub); }",
          "  };",
          "}",
          "function firestore() { return { collection: function (n) { return query(n); }, settings: function () {} }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return new Date(); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; } };",
          "firestore.Timestamp = { now: function () { return { toDate: function () { return new Date(); }, toMillis: function () { return Date.now(); } }; }, fromDate: function (d) { return { toDate: function () { return d; }, toMillis: function () { return d.getTime(); } }; } };",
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
  // Every Storage request gets HTTP 402, like the closed-billing outage.
  await page.route(/firebasestorage\.googleapis\.com|\.firebasestorage\.app/, (route) =>
    route.fulfill({ status: 402, contentType: "application/json", body: '{"error":{"code":402,"message":"Payment required"}}' })
  );
}

// Visible <img> elements that failed to load (would show broken-image icons).
async function brokenImages(page) {
  return page.evaluate(() =>
    Array.from(document.images)
      .filter((img) => {
        const src = img.getAttribute("src") || "";
        if (!src || src.startsWith("data:")) return false;
        const visible = getComputedStyle(img).display !== "none" && img.getClientRects().length > 0;
        return visible && img.complete && img.naturalWidth === 0;
      })
      .map((img) => img.outerHTML.slice(0, 160))
  );
}

test.describe("Storage outage fallback", () => {
  test("directory: broken avatars become initials circles", async ({ page }) => {
    await stubFirebase(page);
    await page.goto("/directory.html");
    await expect(page.locator(".dir-card")).toHaveCount(3, { timeout: 15_000 });
    await expect(page.locator(".tbc-initials")).toHaveCount(2);
    await expect(page.locator(".tbc-initials", { hasText: "JD" })).toHaveCount(1);
    await expect(page.locator(".tbc-initials", { hasText: "BS" })).toHaveCount(1);
    expect(await brokenImages(page)).toEqual([]);
  });

  test("gallery: broken photos become neutral placeholders", async ({ page }) => {
    await stubFirebase(page);
    await page.goto("/upload-photos.html?tab=gallery");
    await expect(page.locator(".gallery-item")).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator(".gallery-item .tbc-photo-placeholder")).toHaveCount(2);
    expect(await brokenImages(page)).toEqual([]);
  });

  test("home: broken photo tile image becomes a placeholder", async ({ page }) => {
    await stubFirebase(page);
    await page.goto("/index.html");
    await expect(page.locator("#btn-upload .tbc-photo-placeholder")).toHaveCount(1, { timeout: 15_000 });
    expect(await brokenImages(page)).toEqual([]);
  });

  test("profile: broken avatar becomes initials, and a Storage upload failure shows the friendly message", async ({ page }) => {
    await stubFirebase(page);
    await page.route("**/firebase-storage-compat.js", (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: [
          "window.firebase.storage = function () { return { ref: function () { return {",
          "  put: function () { var err = new Error('Firebase Storage: An unknown error occurred (storage/unknown).'); err.code = 'storage/unknown'; err.status = 402;",
          "    return { on: function (ev, p, e) { setTimeout(function () { e(err); }, 10); }, snapshot: {} }; },",
          "  getDownloadURL: function () { return Promise.reject(new Error('402')); } }; } }; };",
        ].join("\n"),
      })
    );
    await page.goto("/profile.html");
    await expect(page.locator("#picWrap .tbc-initials")).toHaveCount(1, { timeout: 15_000 });
    await expect(page.locator("#picWrap .tbc-initials")).toHaveText("JD");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAHoDQAZoIYWQ==", "base64");
    await page.setInputFiles("#picLibrary", { name: "a.png", mimeType: "image/png", buffer: png });
    await expect(page.locator("#picMsg")).toHaveText("Photo uploads are temporarily unavailable. Please try again later.", { timeout: 15_000 });
    await expect(page.locator("#picProgress")).toBeHidden();
    expect(await brokenImages(page)).toEqual([]);
  });
});
