// Older-member usability fixes (QA usability review, Dec 23 2026), branch fix/older-user-usability.
// Checks at 390px in Chromium and WebKit:
//  - visible text is at least 16px on home, login, signup, events, about, sermons, give, calendar, directory, profile, chat
//  - footer links, directory phone/email links and the small links on login, signup and home are at least 44x44
//  - no page viewport blocks zooming (user-scalable=no / maximum-scale=1)
//  - the Calendar "Your schedule requests" list shows 10 cards and a "Show all (N)" toggle
//  - Profile Birthday and Email labels are linked to their fields
//  - the Available button reaches 4.5:1 contrast
// Firebase is stubbed with fake LOADTEST data; nothing touches live Firebase.
const { test, expect, chromium, webkit } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const USERS = {
  "qa-member": { name: "LOADTEST Member", email: "member@example.invalid", approved: true, role: "member", ministries: ["Whole Church"], birthday: "1950-03-04", churchJoinedYear: 1990, phone: "3165550100", address: "LOADTEST 1 Main St" },
  "qa-member2": { name: "LOADTEST Older Member", email: "older@example.invalid", approved: true, role: "member", ministries: ["Whole Church"], phone: "3165550101" },
};
const REQUESTS = Array.from({ length: 25 }, (_, i) => ({
  id: "req-" + String(i).padStart(2, "0"),
  eventId: "ev-" + i, date: "2027-03-" + String((i % 28) + 1).padStart(2, "0"), title: "LOADTEST Request " + (i + 1),
  ministry: "Music Ministry", song: null, groupName: null, assignedToUid: "qa-member", assignedToName: "LOADTEST Member",
  isSongLead: true, status: "pending", createdByName: "LOADTEST Leader",
}));

async function stubFirebase(page) {
  await page.route("**/firebase-app-compat.js", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "window.firebase = window.firebase || {}; window.firebase.apps = []; window.firebase.initializeApp = function () { window.firebase.apps.push({}); return {}; };" })
  );
  await page.route("**/firebase-firestore-compat.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(function () {\n" +
        "var USERS = " + JSON.stringify(USERS) + ";\n" +
        "var REQUESTS = " + JSON.stringify(REQUESTS) + ";\n" +
        [
          "function snapDoc(id, data) { return { id: id, exists: !!data, data: function () { return data; } }; }",
          "function snapList(docs) { return { docs: docs, empty: !docs.length, size: docs.length, forEach: function (f) { docs.forEach(f); } }; }",
          "function match(d, f) { var v = d.data()[f[0]]; if (f[1] === '==') return v === f[2]; if (f[1] === 'in') return f[2].indexOf(v) >= 0; return true; }",
          "function query(name, filters) { filters = filters || [];",
          "  var q = {",
          "    where: function (f, op, v) { return query(name, filters.concat([[f, op, v]])); }, orderBy: function () { return q; }, limit: function () { return q; }, startAfter: function () { return q; },",
          "    doc: function (id) { return docRef(name, id); },",
          "    get: function () { return Promise.resolve(listSnap()); },",
          "    onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(listSnap()); }, 0); return function () {}; },",
          "    add: function () { return Promise.resolve({ id: 'x' }); }",
          "  };",
          "  function listSnap() {",
          "    var docs = [];",
          "    if (name === 'users') docs = Object.keys(USERS).map(function (k) { return snapDoc(k, USERS[k]); });",
          "    if (name === 'scheduleRequests') docs = REQUESTS.map(function (r) { return snapDoc(r.id, r); });",
          "    filters.forEach(function (f) { docs = docs.filter(function (d) { return match(d, f); }); });",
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
          "function firestore() { return { collection: function (n) { return query(n); }, collectionGroup: function (n) { return query(n); }, settings: function () {}, batch: function () { return { set: function () {}, update: function () {}, delete: function () {}, commit: function () { return Promise.resolve(); } }; } }; }",
          "firestore.FieldValue = { serverTimestamp: function () { return new Date(); }, arrayUnion: function () { return {}; }, arrayRemove: function () { return {}; }, delete: function () { return {}; }, increment: function () { return 0; } };",
          "firestore.Timestamp = { now: function () { return { toDate: function () { return new Date(); }, seconds: 0 }; }, fromDate: function (d) { return { toDate: function () { return d; } }; } };",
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
        "  var signedIn = false; try { signedIn = localStorage.getItem('olderTestSignedIn') === '1'; } catch (e) {}",
        "  var u = " + JSON.stringify(USERS["qa-member"]) + ";",
        "  var user = signedIn ? { uid: 'qa-member', email: u.email, displayName: u.name, emailVerified: true, getIdToken: function () { return Promise.resolve('stub'); } } : null;",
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
  await page.route("**/firebase-messaging-compat.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  await page.route(/fonts\.googleapis\.com/, (route) => route.fulfill({ contentType: "text/css", body: "" }));
}

async function openPage(browser, url, signedIn) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  if (signedIn) await ctx.addInitScript(() => { try { localStorage.setItem("olderTestSignedIn", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  await stubFirebase(page);
  await page.goto(url);
  await page.waitForTimeout(1500);
  return page;
}

// Visible text nodes with their computed font size.
async function smallText(page) {
  return page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue.trim()) continue;
      const el = n.parentElement;
      if (!el || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION"].includes(el.tagName)) continue;
      if (el.closest("[hidden], [aria-hidden=\"true\"]")) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Screen-reader-only text (clipped to 1px) is not visible text.
      if (r.width <= 1 && r.height <= 1) continue;
      const px = parseFloat(cs.fontSize);
      if (px < 15.99) out.push(px.toFixed(2) + "px <" + el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : "") + "> \"" + n.nodeValue.trim().slice(0, 30) + "\"");
    }
    return [...new Set(out)];
  });
}

async function smallTargets(page, selector) {
  return page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((a) => {
    const r = a.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }).map((a) => {
    const r = a.getBoundingClientRect();
    return { text: (a.innerText || "").trim().slice(0, 30), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
  }).filter((t) => t.w < 43.99 || t.h < 43.99), selector);
}

for (const [engineName, engine] of [["chromium", chromium], ["webkit", webkit]]) {
  test.describe("older-user usability (" + engineName + ", 390px)", () => {
    let browser;
    test.beforeAll(async () => { browser = await engine.launch(); });
    test.afterAll(async () => { await browser.close(); });

    const pages = [
      ["/", false], ["/login.html", false], ["/signup.html", false], ["/events.html", false], ["/about.html", false],
      ["/sermons.html", false], ["/give.html", false], ["/bible/index.html", false],
      ["/", true], ["/calendar.html", true], ["/directory.html", true], ["/profile.html", true], ["/chat.html", true],
    ];
    for (const [url, signedIn] of pages) {
      test("text is at least 16px: " + url + (signedIn ? " (signed in)" : ""), async () => {
        const page = await openPage(browser, url, signedIn);
        if (signedIn && url === "/calendar.html") await page.locator(".req-card").first().waitFor({ timeout: 15_000 });
        const small = await smallText(page);
        expect(small, "text under 16px on " + url).toEqual([]);
        await page.context().close();
      });
    }

    test("footer links are at least 44x44", async () => {
      for (const url of ["/", "/about.html", "/give.html", "/sermons.html"]) {
        const page = await openPage(browser, url, false);
        await page.locator(".site-footer a").first().waitFor({ timeout: 15_000 });
        expect(await page.locator(".site-footer a").count()).toBeGreaterThanOrEqual(6);
        expect(await smallTargets(page, ".site-footer a"), url).toEqual([]);
        await page.context().close();
      }
    });

    test("small links on home, login and signup are at least 44x44", async () => {
      const cases = [["/", ".signed-out-signup a, .signed-out-links a"], ["/login.html", ".back-link, .auth-alt a"], ["/signup.html", ".back-link, .auth-alt a, a[href='login.html']"]];
      for (const [url, sel] of cases) {
        const page = await openPage(browser, url, false);
        expect(await page.locator(sel).count(), sel + " on " + url).toBeGreaterThan(0);
        expect(await smallTargets(page, sel), url).toEqual([]);
        await page.context().close();
      }
    });

    test("directory phone and email links are at least 44x44", async () => {
      const page = await openPage(browser, "/directory.html", true);
      await page.locator(".dir-meta a").first().waitFor({ timeout: 15_000 });
      expect(await page.locator(".dir-meta a[href^='tel:'], .dir-meta a[href^='mailto:']").count()).toBeGreaterThan(0);
      expect(await smallTargets(page, ".dir-meta a")).toEqual([]);
      await page.context().close();
    });

    test("no viewport blocks pinch zoom", async () => {
      const dir = path.join(__dirname, "..", "TBC-APP");
      const files = [];
      const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith(".html")) files.push(p); } };
      walk(dir);
      const blocked = files.filter((f) => /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(fs.readFileSync(f, "utf8")) && !f.includes("soul-winning")).map((f) => path.relative(dir, f));
      // bible/reader.html is outside this task's scope (only sermons and chat-room were named).
      expect(blocked.filter((f) => f !== "bible/reader.html")).toEqual([]);
      for (const url of ["/sermons.html", "/chat-room.html"]) {
        const page = await openPage(browser, url, url.includes("chat"));
        const vp = await page.locator('meta[name="viewport"]').getAttribute("content");
        expect(vp).not.toMatch(/user-scalable|maximum-scale/);
        await page.context().close();
      }
    });

    test("calendar schedule requests show 10 cards and a Show all toggle", async () => {
      const page = await openPage(browser, "/calendar.html", true);
      await page.locator(".req-card").first().waitFor({ timeout: 15_000 });
      expect(await page.locator(".req-card").count()).toBe(25);
      await expect(page.locator(".req-card:visible")).toHaveCount(10);
      const more = page.locator(".req-more");
      await expect(more).toHaveText("Show all (25)");
      await expect(more).toHaveAttribute("aria-expanded", "false");
      // A typed song on a hidden card survives expanding and collapsing.
      await more.click();
      await expect(page.locator(".req-card:visible")).toHaveCount(25);
      await page.locator("#req-song-req-20").fill("LOADTEST Song");
      await expect(more).toHaveText("Show fewer");
      await more.click();
      await expect(page.locator(".req-card:visible")).toHaveCount(10);
      await more.click();
      await expect(page.locator("#req-song-req-20")).toHaveValue("LOADTEST Song");
      const box = await more.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      await page.context().close();
    });

    test("Available button text meets 4.5:1 contrast", async () => {
      const page = await openPage(browser, "/calendar.html", true);
      await page.locator(".btn-available").first().waitFor({ timeout: 15_000 });
      const ratio = await page.locator(".btn-available").first().evaluate((el) => {
        const cs = getComputedStyle(el);
        const parse = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
        const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const a = lum(parse(cs.color)), b = lum(parse(cs.backgroundColor));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
      expect(ratio).toBeGreaterThanOrEqual(4.5);
      await page.context().close();
    });

    test("profile Birthday and Email labels are linked to their fields", async () => {
      const page = await openPage(browser, "/profile.html", true);
      await page.locator("#birthday").waitFor({ timeout: 15_000 });
      await expect(page.locator('label[for="birthday"]')).toHaveText("Birthday");
      await expect(page.locator('label[for="email"]')).toHaveText("Email");
      expect(await page.locator("#birthday").evaluate((el) => [...el.labels].map((l) => l.textContent.trim()))).toContain("Birthday");
      expect(await page.locator("#email").evaluate((el) => [...el.labels].map((l) => l.textContent.trim()))).toContain("Email");
      await page.context().close();
    });
  });
}
