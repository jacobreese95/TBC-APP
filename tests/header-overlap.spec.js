// Floating header buttons (home logo, notification bell, hamburger menu):
// Previously these sat position:fixed at top:14px with no sticky/fixed bar behind them on
// scrolling pages, so they floated directly over form inputs (e.g. the Address field on a
// tall admin member card, or Birthday on profile edit).
// Now <header> is sticky (z-index 1000) with an opaque background, and pages without a
// <header> get a fixed opaque top bar (body:not(:has(> header))::before, z-index 1000)
// with matching top padding and scroll-padding-top.
// Checks in both WebKit and Chromium at 390px and 1280px. Firebase is stubbed with fake
// LOADTEST data; nothing touches live Firebase.
const { test, expect, webkit, chromium } = require("@playwright/test");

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
    try { localStorage.setItem("tbc-theme", "dark"); } catch (e) {}
  });
}

async function checkHeaderBar(page, label, opts = {}) {
  const res = await page.evaluate((scrollAtTop) => {
    const hdr = document.querySelector("body > header");
    let barTop = 0, barBottom = 0, barOpaque = false, barZ = 0;
    if (hdr) {
      const r = hdr.getBoundingClientRect();
      const cs = getComputedStyle(hdr);
      barTop = r.top;
      barBottom = r.bottom;
      barZ = parseInt(cs.zIndex, 10) || 0;
      const hasBg = cs.backgroundImage !== "none" || (cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent");
      barOpaque = parseFloat(cs.opacity) === 1 && hasBg && r.width >= window.innerWidth - 1;
    } else {
      const cs = getComputedStyle(document.body, "::before");
      barTop = 0;
      barBottom = parseFloat(cs.height) || 0;
      barZ = parseInt(cs.zIndex, 10) || 0;
      barOpaque = cs.content !== "none" && cs.position === "fixed" && parseFloat(cs.opacity) === 1 &&
        cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
    }

    const btns = [...document.querySelectorAll("#home-logo-btn, #notif-bell, .hamburger")].filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
    });
    const btnRects = btns.map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.id || el.className, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    });

    const controls = [...document.querySelectorAll("input, select, textarea, button")].filter((el) => {
      if (el.closest("header") || el.id === "notif-bell" || el.classList.contains("hamburger") || el.closest(".nav-drawer") || el.closest(".notif-panel")) return false;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || el.type === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
    });

    const overlaps = [];
    for (const c of controls) {
      const r = c.getBoundingClientRect();
      for (const b of btnRects) {
        const hit = r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
        if (hit && scrollAtTop) {
          overlaps.push((c.id || c.tagName) + " overlaps " + b.id + " at top");
        }
      }
    }

    // For every header button, its center point must resolve to that button (never covered by content).
    const btnBlocked = [];
    for (const el of btns) {
      const r = el.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!topEl || (topEl !== el && !el.contains(topEl))) {
        btnBlocked.push((el.id || el.className) + " hit " + (topEl ? topEl.tagName + "#" + topEl.id : "null"));
      }
    }

    return { barTop, barBottom, barOpaque, barZ, btnCount: btnRects.length, btnRects, overlaps, btnBlocked };
  }, !!opts.atTop);

  expect(res.barOpaque, label + ": header bar must have an opaque background").toBe(true);
  expect(res.barTop, label + ": header bar must sit at top of viewport").toBeLessThanOrEqual(1);
  expect(res.barBottom, label + ": header bar height >= 68px").toBeGreaterThanOrEqual(68);
  expect(res.btnCount, label + ": at least one header button visible").toBeGreaterThan(0);
  for (const b of res.btnRects) {
    expect(b.top, label + " " + b.id + " top inside bar").toBeGreaterThanOrEqual(-1);
    expect(b.bottom, label + " " + b.id + " bottom inside bar").toBeLessThanOrEqual(res.barBottom + 1);
  }
  expect(res.overlaps, label + ": no content control overlaps header buttons at top").toEqual([]);
  expect(res.btnBlocked, label + ": header buttons stay on top of content").toEqual([]);
  return res;
}

async function checkScrollTargetClearsBar(page, selector, label) {
  const loc = page.locator(selector).first();
  await expect(loc).toBeVisible();
  await loc.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(150);
  const bar = await checkHeaderBar(page, label + " (scrolled to " + selector + ")");
  const rect = await loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  });
  expect(rect.top, label + ": " + selector + " must land below header bar (" + rect.top.toFixed(1) + " vs " + bar.barBottom.toFixed(1) + ")").toBeGreaterThanOrEqual(bar.barBottom - 1);
  for (const b of bar.btnRects) {
    const hit = rect.left < b.right && rect.right > b.left && rect.top < b.bottom && rect.bottom > b.top;
    expect(hit, label + ": " + selector + " must not intersect " + b.id).toBe(false);
  }
}

// Close the nav drawer by clicking the overlay.
// At 390px the drawer is 280px wide and slides in from the right over 0.35s
// (.nav-drawer { right: -280px; transition: right 0.35s }), so once it is open it covers
// the overlay's center point. A plain overlay click then lands on the drawer, and
// Playwright keeps retrying until the 60s test timeout (CI flake on WebKit @ 390px).
// If the click happens during the slide, before the drawer reaches the center, it passes,
// which is why the failure is intermittent.
// Fix: wait for the drawer's slide to finish, then click the overlay at a point that is
// outside the drawer's bounding box (in the uncovered strip beside it).
async function closeDrawerViaOverlay(page) {
  const drawer = page.locator("#navDrawer");
  const overlay = page.locator("#navOverlay");
  await expect(drawer).toHaveClass(/open/);
  // Wait until no transition/animation on the drawer (or its descendants) is still running,
  // then confirm its position is stable.
  await drawer.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})))
  );
  let prev = null;
  await expect
    .poll(async () => {
      const box = await drawer.boundingBox();
      const key = box ? [box.x, box.y, box.width, box.height].map((v) => v.toFixed(1)).join(",") : "none";
      const stable = key === prev;
      prev = key;
      return stable;
    }, { timeout: 5_000, intervals: [50, 50, 100] })
    .toBe(true);

  const d = await drawer.boundingBox();
  const o = await overlay.boundingBox();
  const vp = page.viewportSize();
  if (!d || !o) throw new Error("nav drawer or overlay has no bounding box");
  const width = Math.min(o.width, vp ? vp.width : o.width);
  const height = Math.min(o.height, vp ? vp.height : o.height);
  // Candidate points in overlay coordinates, preferring the strip left of the drawer.
  const yMid = height / 2;
  const candidates = [
    { x: (d.x - o.x) / 2, y: yMid },
    { x: (d.x + d.width - o.x + width) / 2, y: yMid },
    { x: width / 2, y: (d.y - o.y) / 2 },
    { x: width / 2, y: (d.y + d.height - o.y + height) / 2 },
  ];
  const margin = 4;
  const point = candidates.find((c) => {
    if (!(c.x > margin && c.x < width - margin && c.y > margin && c.y < height - margin)) return false;
    const px = o.x + c.x, py = o.y + c.y;
    return px < d.x || px > d.x + d.width || py < d.y || py > d.y + d.height;
  });
  if (!point) throw new Error("no overlay point outside the open drawer: drawer=" + JSON.stringify(d) + " overlay=" + JSON.stringify(o));
  await overlay.click({ position: { x: Math.round(point.x), y: Math.round(point.y) }, timeout: 10_000 });
  await expect(drawer).not.toHaveClass(/open/);
  await expect(overlay).not.toHaveClass(/open/);
}

for (const [engineName, launcher] of [["WebKit", webkit], ["Chromium", chromium]]) {
  test.describe("Solid header bar & no button overlap (" + engineName + ")", () => {
    let browser;
    test.beforeAll(async () => { browser = await launcher.launch(); });
    test.afterAll(async () => { if (browser) await browser.close(); });

    for (const vp of [{ width: 390, height: 844, isMobile: true }, { width: 1280, height: 800, isMobile: false }]) {
      test(engineName + " @ " + vp.width + "px: admin tall card, profile, calendar, home, messages, bible", async () => {
        const ctx = await browser.newContext({
          baseURL: test.info().project.use.baseURL,
          viewport: { width: vp.width, height: vp.height },
          isMobile: vp.isMobile,
          hasTouch: vp.isMobile,
          serviceWorkers: "block",
        });
        const page = await ctx.newPage();
        await stubFirebase(page);

        // 1. Admin tall member card: top, mid-scroll, scrolled to Address, and drawer z-index
        await page.goto("/admin.html");
        await page.locator("#address-qa-member").waitFor({ timeout: 15_000 });
        await checkHeaderBar(page, "admin top", { atTop: true });
        await checkScrollTargetClearsBar(page, "#address-qa-member", "admin address");
        await checkScrollTargetClearsBar(page, "#role-qa-member", "admin role");
        // Drawer opens above the header bar
        await page.locator("button.hamburger").click();
        await expect(page.locator("#navDrawer")).toHaveClass(/open/);
        const drawerAbove = await page.evaluate(() => {
          const dz = parseInt(getComputedStyle(document.getElementById("navDrawer")).zIndex, 10) || 0;
          const hz = parseInt(getComputedStyle(document.querySelector("body > header")).zIndex, 10) || 0;
          return dz > hz;
        });
        expect(drawerAbove, "nav drawer z-index above header bar").toBe(true);
        await closeDrawerViaOverlay(page);

        // 2. Profile edit (no <header>): top + scrolled to Birthday & Address
        await page.goto("/profile.html");
        await page.locator("#birthday").waitFor({ timeout: 15_000 });
        await checkHeaderBar(page, "profile top", { atTop: true });
        await checkScrollTargetClearsBar(page, "#birthday", "profile birthday");
        await checkScrollTargetClearsBar(page, "#address", "profile address");

        // 3. Calendar: top + scrolled to Add Event Date
        await page.goto("/calendar.html");
        await page.locator("#event-date").waitFor({ state: "visible", timeout: 15_000 });
        await checkHeaderBar(page, "calendar top", { atTop: true });
        await checkScrollTargetClearsBar(page, "#event-date", "calendar event-date");

        // 4. Home (no <header>)
        await page.goto("/index.html");
        await page.locator("h1.home-title").waitFor({ timeout: 15_000 });
        await checkHeaderBar(page, "home top", { atTop: true });

        // 5. Messages: header stays solid and composer/content don't overlap
        await page.goto("/messages.html?to=qa-member");
        await page.locator("#dm-composer").waitFor({ state: "visible", timeout: 15_000 });
        await checkHeaderBar(page, "messages top", { atTop: true });
        await expect(page.locator("#dm-input")).toBeVisible();

        // 6. Bible reader (loads bible/style.css)
        await page.goto("/bible/reader.html");
        await page.locator("#bookSelect").waitFor({ timeout: 15_000 });
        await checkHeaderBar(page, "bible reader top", { atTop: true });

        await ctx.close();
      });
    }
  });
}
