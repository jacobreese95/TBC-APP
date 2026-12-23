// Direct messages: a thread with a recipient who can't receive messages (unapproved,
// suspended or missing user) shows a persistent inline notice in place of the composer,
// and a permission-denied error on send shows the same notice. Firebase is fully stubbed,
// so nothing touches live Firebase or real data.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

// Screenshots go to the shared orchestrator folder on the dev box only (DM_SHOTS overrides; skipped elsewhere, e.g. CI).
const SHOTS = process.env.DM_SHOTS || (fs.existsSync("/workspace/tbc-orchestrator/screenshots") ? "/workspace/tbc-orchestrator/screenshots/fix/dm-unavailable-recipient" : null);
const NOTICE = "This person can't receive messages right now.";

const USERS = {
  "qa-user": { name: "Jane Doe", email: "jane@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "approved-bob": { name: "Bob Approved", email: "bob@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "pending-pat": { name: "Pat Pending", email: "pat@example.invalid", approved: false, role: "member" },
};

// opts.adminReader: the signed-in user can read any user doc (admin rules), so an
//   unapproved recipient comes back as a readable doc with approved: false.
// opts.denyWrites: every conversations write fails with permission-denied.
async function stubFirebase(page, opts = {}) {
  const cfg = JSON.stringify({ users: USERS, adminReader: !!opts.adminReader, denyWrites: !!opts.denyWrites });
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var CFG = " + cfg + ";\n" +
        "var USERS = CFG.users;\n" +
        "window.__writes = [];\n" +
        [
          "function denied() { var e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; return Promise.reject(e); }",
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
          "function query(name, p, filters) { p = p || name; filters = filters || [];",
          "  var q = {",
          "    where: function (f, op, v) { return query(name, p, filters.concat([[f, op, v]])); }, orderBy: function () { return q; }, limit: function () { return q; },",
          "    doc: function (id) { return docRef(name, id, p + '/' + id); },",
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
          "function docRef(name, id, p) { p = p || name + '/' + id;",
          "  var parts = p.split('/');",
          "  return {",
          "    id: id,",
          "    get: function () {",
          "      if (parts[0] === 'users' && parts.length === 2) {",
          "        var u = USERS[id];",
          "        // Rules: a member may get another user's doc only if it is approved.",
          "        if (id !== 'qa-user' && !CFG.adminReader && !(u && u.approved === true)) return denied();",
          "        return Promise.resolve(snapDoc(id, u || null));",
          "      }",
          "      return Promise.resolve(snapDoc(id, null));",
          "    },",
          "    set: function (data) {",
          "      if (parts[0] === 'conversations' && parts.indexOf('reads') === -1) {",
          "        if (CFG.denyWrites) return denied();",
          "        window.__writes.push({ path: p, data: data });",
          "      }",
          "      return Promise.resolve();",
          "    },",
          "    update: function () { return Promise.resolve(); }, delete: function () { return Promise.resolve(); },",
          "    onSnapshot: function (a, b) {",
          "      var cb = typeof a === 'function' ? a : b;",
          "      setTimeout(function () { var s = snapList([]); s.metadata = { fromCache: false }; cb(s); }, 0);",
          "      return function () {};",
          "    },",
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

for (const width of [390, 1280]) {
  test.describe("DM unavailable recipient @ " + width + "px", () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });

    test("?to= an unapproved user shows the notice and no composer", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/messages.html?to=pending-pat");
      const notice = page.locator("#dm-unavailable");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText(NOTICE);
      await expect(notice).toHaveAttribute("role", "status");
      await expect(page.locator("#dm-composer")).toBeHidden();
      await expect(page.locator("#dm-send-btn")).toBeHidden();
      await expect(page.locator("#dm-input")).toBeHidden();
      // Notice stays put (not a toast).
      await page.waitForTimeout(1500);
      await expect(notice).toBeVisible();
      // (read receipts under conversations/{cid}/reads are not recorded as sends)
      await shot(page, "unapproved-recipient", width);
    });

    test("?to= a missing user shows the notice (admin can read the missing doc)", async ({ page }) => {
      await stubFirebase(page, { adminReader: true });
      await page.goto("/messages.html?to=nobody-here");
      await expect(page.locator("#dm-unavailable")).toHaveText(NOTICE);
      await expect(page.locator("#dm-composer")).toBeHidden();
    });

    test("admin opening ?to= an unapproved user sees the notice", async ({ page }) => {
      await stubFirebase(page, { adminReader: true });
      await page.goto("/messages.html?to=pending-pat");
      await expect(page.locator("#dm-unavailable")).toHaveText(NOTICE);
      await expect(page.locator("#dm-composer")).toBeHidden();
    });

    test("permission-denied on send shows the notice text", async ({ page }) => {
      await stubFirebase(page, { denyWrites: true });
      await page.goto("/messages.html?to=approved-bob");
      await expect(page.locator("#dm-composer")).toBeVisible();
      await page.locator("#dm-input").fill("LOADTEST hello");
      await page.locator("#dm-send-btn").click();
      const notice = page.locator("#dm-unavailable");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText(NOTICE);
      await expect(page.locator("#dm-composer")).toBeHidden();
      await expect(page.locator("#dm-send-status")).toBeHidden();
      await expect(page.locator("#dm-input")).toHaveValue("LOADTEST hello");
      await shot(page, "permission-denied-send", width);
    });

    test("approved recipient is unchanged: composer works and the message is written", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/messages.html?to=approved-bob");
      await expect(page.locator("#dm-composer")).toBeVisible();
      await expect(page.locator("#dm-send-btn")).toBeVisible();
      await expect(page.locator("#dm-unavailable")).toBeHidden();
      await expect(page.locator("#dm-thread-name")).toHaveText("Bob Approved");
      await page.locator("#dm-input").fill("LOADTEST hi Bob");
      await page.locator("#dm-send-btn").click();
      await expect.poll(() => page.evaluate(() => window.__writes.length)).toBe(2);
      const writes = await page.evaluate(() => window.__writes);
      expect(writes[0].path).toBe("conversations/approved-bob__qa-user");
      expect(writes[1].path).toMatch(/^conversations\/approved-bob__qa-user\/messages\//);
      expect(writes[1].data.text).toBe("LOADTEST hi Bob");
      await expect(page.locator("#dm-unavailable")).toBeHidden();
      await expect(page.locator("#dm-input")).toHaveValue("");
      await shot(page, "approved-recipient", width);
    });

    test("new-message picker lists only approved members", async ({ page }) => {
      await stubFirebase(page);
      await page.goto("/messages.html");
      await page.locator("#dm-new-btn").click();
      const items = page.locator("#dm-picker-list .dm-conv");
      await expect(items).toHaveCount(1);
      await expect(items.first()).toHaveAttribute("data-uid", "approved-bob");
      await expect(page.locator('#dm-picker-list [data-uid="pending-pat"]')).toHaveCount(0);
      await expect(page.locator('#dm-picker-list [data-uid="qa-user"]')).toHaveCount(0);
    });
  });
}
