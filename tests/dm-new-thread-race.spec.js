// Regression test for fix/dm-new-thread-race:
// When sending the first DM in a brand-new conversation, Firestore latency compensation fires
// local onSnapshot callbacks with hasPendingWrites: true BEFORE conversations/{cid} commits on
// the server. Because firestore.rules checks get(/conversations/{cid}).data.participants for
// messages/reads subcollections, subscribing to those subcollections before the server commit
// fails with permission-denied, showing "Could not load this conversation right now." in the
// thread pane and leaving the new conversation missing from the list until reload.
//
// This stub faithfully models that latency-compensation window:
// - convRef.set(...) immediately emits a local snapshot (hasPendingWrites: true) while the
//   server does NOT yet have conversations/{cid}.
// - Any subcollection listener attached before the server commit fails with permission-denied.
// - After a short delay, the server commits conversations/{cid}, emits a confirmed snapshot
//   (hasPendingWrites: false), and resolves convRef.set(...).
// Firebase is fully stubbed: nothing touches live Firebase or real data.
const { test, expect } = require("@playwright/test");

const USERS = {
  "qa-m1": { name: "LOADTEST-feat-m1", email: "m1@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "qa-m2": { name: "LOADTEST-feat-m2", email: "m2@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
  "qa-m3": { name: "LOADTEST-feat-m3", email: "m3@example.invalid", approved: true, role: "leader", leaderOf: ["LOADTEST DM Group"] },
};
const CID12 = "qa-m1__qa-m2";
const CID13 = "qa-m1__qa-m3";

async function stubFirebaseWithLatencyCompensation(page) {
  const cfg = JSON.stringify({ users: USERS, cid12: CID12, cid13: CID13 });
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var CFG = " + cfg + ";\n" +
        [
          "var USERS = CFG.users;",
          "var now = Date.now() - 60000;",
          "function tsObj(v) { return { __ts: v, toMillis: function () { return v; } }; }",
          "function srv(v) { return v && v.__ts && !v.toMillis ? tsObj(v.__ts) : v; }",
          "function fix(d) { var out = {}; Object.keys(d || {}).forEach(function (k) { out[k] = srv(d[k]); }); return out; }",
          // serverConvs holds server-committed conversation docs; pendingConvs holds local
          // latency-compensated docs not yet committed on the server.
          "var serverConvs = {};",
          "var pendingConvs = {};",
          "var msgs = {};",
          "var reads = {};",
          "serverConvs[CFG.cid12] = { participants: ['qa-m1', 'qa-m2'], lastMessage: 'Existing hello', lastSenderId: 'qa-m1', updatedAt: tsObj(now), lastMessageAt: tsObj(now) };",
          "msgs[CFG.cid12] = { m_seed: { senderId: 'qa-m1', senderName: 'LOADTEST-feat-m1', text: 'Existing hello', clientId: 'm_seed', createdAt: tsObj(now) } };",
          "window.__denied = [];",
          "var convListeners = [];",
          "var msgListeners = {};",
          "var readListeners = {};",
          "function deniedErr() { var e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; return e; }",
          "function convExistsOnServer(cid) { var c = serverConvs[cid]; return !!c && (c.participants || []).indexOf('qa-m1') !== -1; }",
          "function makeConvSnap() {",
          "  var ids = {};",
          "  Object.keys(serverConvs).forEach(function (k) { ids[k] = 1; });",
          "  Object.keys(pendingConvs).forEach(function (k) { ids[k] = 1; });",
          "  var docs = Object.keys(ids).map(function (cid) {",
          "    var pending = !!pendingConvs[cid];",
          "    var data = pending ? pendingConvs[cid] : serverConvs[cid];",
          "    return { id: cid, exists: true, ref: convDocRef(cid), data: function () { return data; }, metadata: { hasPendingWrites: pending, fromCache: false } };",
          "  });",
          "  return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); }, metadata: { hasPendingWrites: Object.keys(pendingConvs).length > 0, fromCache: false } };",
          "}",
          "function notifyConvs() { convListeners.slice().forEach(function (fn) { fn(makeConvSnap()); }); }",
          "function notifyMsgs(cid) {",
          "  var list = (msgListeners[cid] || []).slice();",
          "  var arr = Object.keys(msgs[cid] || {}).map(function (id) { var d = msgs[cid][id]; return { id: id, exists: true, data: function () { return d; }, metadata: { hasPendingWrites: false } }; });",
          "  var snap = { docs: arr, empty: !arr.length, size: arr.length, forEach: function (f) { arr.forEach(f); }, metadata: { fromCache: false } };",
          "  list.forEach(function (fn) { fn(snap); });",
          "}",
          "function convDocRef(cid) {",
          "  return {",
          "    id: cid,",
          "    set: function (data, opts) {",
          "      var localData = Object.assign({}, serverConvs[cid] || {}, data || {});",
          "      // Latency compensation: emit local pending snapshot immediately before server commit.",
          "      pendingConvs[cid] = localData;",
          "      notifyConvs();",
          "      return new Promise(function (resolve) {",
          "        setTimeout(function () {",
          "          serverConvs[cid] = fix(localData);",
          "          delete pendingConvs[cid];",
          "          notifyConvs();",
          "          resolve();",
          "        }, 120);",
          "      });",
          "    },",
          "    collection: function (sub) {",
          "      if (sub === 'messages') {",
          "        return {",
          "          orderBy: function () { return this; },",
          "          limit: function () { return this; },",
          "          doc: function (id) {",
          "            return {",
          "              id: id,",
          "              set: function (d) {",
          "                if (!convExistsOnServer(cid)) { window.__denied.push('set:messages/' + cid); return Promise.reject(deniedErr()); }",
          "                msgs[cid] = msgs[cid] || {};",
          "                msgs[cid][id] = fix(d);",
          "                setTimeout(function () { notifyMsgs(cid); }, 10);",
          "                return Promise.resolve();",
          "              }",
          "            };",
          "          },",
          "          onSnapshot: function (a, b, c) {",
          "            var cb = typeof a === 'function' ? a : b;",
          "            var err = typeof a === 'function' ? b : c;",
          "            if (!convExistsOnServer(cid)) {",
          "              window.__denied.push('listen:messages/' + cid);",
          "              setTimeout(function () { if (err) err(deniedErr()); }, 5);",
          "              return function () {};",
          "            }",
          "            msgListeners[cid] = msgListeners[cid] || [];",
          "            msgListeners[cid].push(cb);",
          "            setTimeout(function () { notifyMsgs(cid); }, 5);",
          "            return function () { msgListeners[cid] = (msgListeners[cid] || []).filter(function (x) { return x !== cb; }); };",
          "          }",
          "        };",
          "      }",
          "      if (sub === 'reads') {",
          "        return {",
          "          doc: function (uid) {",
          "            return {",
          "              id: uid,",
          "              set: function (d) {",
          "                if (!convExistsOnServer(cid)) { window.__denied.push('set:reads/' + cid); return Promise.reject(deniedErr()); }",
          "                reads[cid] = reads[cid] || {}; reads[cid][uid] = fix(d);",
          "                return Promise.resolve();",
          "              },",
          "              onSnapshot: function (a, b, c) {",
          "                var cb = typeof a === 'function' ? a : b;",
          "                var err = typeof a === 'function' ? b : c;",
          "                if (!convExistsOnServer(cid)) {",
          "                  window.__denied.push('listen:reads/' + cid + '/' + uid);",
          "                  setTimeout(function () { if (err) err(deniedErr()); }, 5);",
          "                  return function () {};",
          "                }",
          "                var d = (reads[cid] || {})[uid] || null;",
          "                setTimeout(function () { cb({ id: uid, exists: !!d, data: function () { return d; } }); }, 5);",
          "                return function () {};",
          "              }",
          "            };",
          "          },",
          "          onSnapshot: function (a, b, c) {",
          "            var cb = typeof a === 'function' ? a : b;",
          "            var err = typeof a === 'function' ? b : c;",
          "            if (!convExistsOnServer(cid)) {",
          "              window.__denied.push('listen:reads/' + cid);",
          "              setTimeout(function () { if (err) err(deniedErr()); }, 5);",
          "              return function () {};",
          "            }",
          "            var map = reads[cid] || {};",
          "            var docs = Object.keys(map).map(function (u) { return { id: u, exists: true, data: function () { return map[u]; } }; });",
          "            setTimeout(function () { cb({ docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }); }, 5);",
          "            return function () {};",
          "          }",
          "        };",
          "      }",
          "      return {};",
          "    }",
          "  };",
          "}",
          "function firestore() {",
          "  return {",
          "    collection: function (name) {",
          "      if (name === 'users') {",
          "        return {",
          "          where: function () { return this; },",
          "          get: function () {",
          "            var docs = Object.keys(USERS).map(function (id) { return { id: id, exists: true, data: function () { return USERS[id]; } }; });",
          "            return Promise.resolve({ docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } });",
          "          },",
          "          doc: function (id) {",
          "            return {",
          "              id: id,",
          "              get: function () { var d = USERS[id] || null; return Promise.resolve({ id: id, exists: !!d, data: function () { return d; } }); },",
          "              onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; var d = USERS[id] || null; setTimeout(function () { cb({ id: id, exists: !!d, data: function () { return d; } }); }, 0); return function () {}; }",
          "            };",
          "          }",
          "        };",
          "      }",
          "      if (name === 'conversations') {",
          "        return {",
          "          where: function () { return this; },",
          "          doc: function (cid) { return convDocRef(cid); },",
          "          onSnapshot: function (a, b) {",
          "            var cb = typeof a === 'function' ? a : b;",
          "            convListeners.push(cb);",
          "            setTimeout(function () { cb(makeConvSnap()); }, 0);",
          "            return function () { convListeners = convListeners.filter(function (x) { return x !== cb; }); };",
          "          }",
          "        };",
          "      }",
          "      return {",
          "        where: function () { return this; }, orderBy: function () { return this; }, limit: function () { return this; },",
          "        doc: function () { return { get: function () { return Promise.resolve({ exists: false, data: function () { return null; } }); }, onSnapshot: function (a, b) { return function () {}; }, collection: function () { return { orderBy: function () { return this; }, limit: function () { return this; }, onSnapshot: function () { return function () {}; } }; } }; },",
          "        onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb({ docs: [], empty: true, size: 0, forEach: function () {} }); }, 0); return function () {}; }",
          "      };",
          "    }",
          "  };",
          "}",
          "firestore.FieldValue = { serverTimestamp: function () { return { __ts: Date.now() }; } };",
          "window.firebase = window.firebase || {};",
          "window.firebase.firestore = firestore;",
          "})();",
        ].join("\n"),
    })
  );
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-auth-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () { var u = { uid: 'qa-m1', email: 'm1@example.invalid', displayName: 'LOADTEST-feat-m1', emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } }; window.firebase = window.firebase || {}; window.firebase.auth = function () { return { currentUser: u, onAuthStateChanged: function (cb) { setTimeout(function () { cb(u); }, 0); return function () {}; }, signOut: function () { return Promise.resolve(); } }; }; })();",
    })
  );
  await page.route("**/firebase-storage-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route(/fonts\.googleapis\.com/, (route) => route.fulfill({ contentType: "text/css", body: "" }));
  await page.route("**/api/push/notify", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
}

for (const vp of [
  { label: "desktop 1280", width: 1280, height: 800 },
  { label: "mobile 390", width: 390, height: 844 },
]) {
  test(`first DM in a new thread shows message without permission-denied and updates list (${vp.label})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const permErrors = [];
    page.on("console", (m) => {
      if (/permission[- ]denied|insufficient permissions/i.test(m.text())) permErrors.push(m.text());
    });
    await stubFirebaseWithLatencyCompensation(page);
    await page.goto("/messages.html");

    // Existing conversation with m2 is visible in the list.
    await expect(page.locator("#dm-conv-list .dm-conv", { hasText: "LOADTEST-feat-m2" })).toBeVisible();

    // Start a new message to m3 (no conversations/{cid13} doc exists yet).
    await page.click("#dm-new-btn");
    await page.locator("#dm-picker-list .dm-conv", { hasText: "LOADTEST-feat-m3" }).click();
    await expect(page.locator("#dm-thread-name")).toHaveText("LOADTEST-feat-m3");
    await expect(page.locator("#dm-messages")).toContainText("Say hello to LOADTEST-feat-m3.");

    // Send the first DM.
    await page.fill("#dm-input", "First hello to m3");
    await page.click("#dm-send-btn");

    // Thread pane must show the sent message and NEVER the permission-denied error.
    await expect(page.locator("#dm-messages .message.sent")).toContainText("First hello to m3");
    await expect(page.locator("#dm-messages")).not.toContainText("Could not load this conversation right now");

    // No permission-denied calls on stub or console.
    expect(await page.evaluate(() => window.__denied)).toEqual([]);
    expect(permErrors).toEqual([]);

    // On desktop 1280, the list is already visible beside the thread and must include m3 immediately.
    // On mobile 390, go back to the list and confirm m3 is present without reloading.
    if (vp.width < 900) {
      await page.click("#dm-thread-back");
    }
    await expect(page.locator("#dm-conv-list .dm-conv", { hasText: "LOADTEST-feat-m3" })).toBeVisible();
    await expect(page.locator("#dm-conv-list .dm-conv", { hasText: "LOADTEST-feat-m3" })).toContainText("First hello to m3");
  });
}
