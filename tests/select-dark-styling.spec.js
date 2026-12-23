// Selects in dark mode: WebKit drew native selects with a near-white background even though
// CSS set a dark background-color, so the light text was almost unreadable (about 1.1:1) and
// the selects did not match the dark text inputs. Selects now drop the native look
// (appearance: none) and use a custom chevron.
// Checks, in WebKit at 390px, dark theme: computed background equals the text input's and is
// dark, the *rendered* background (sampled from a screenshot, since computed style did not
// show the native white) matches too, text color equals the input's, WCAG contrast >= 4.5,
// height within 2px of the text input, appearance none, and a chevron background image.
// Firebase is stubbed with fake LOADTEST data; nothing touches live Firebase.
const { test, expect, webkit } = require("@playwright/test");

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

function parseRgb(s) { return (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number); }
function luminance([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(fg, bg) {
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function info(page, selector) {
  const loc = page.locator(selector).first();
  await expect(loc).toBeVisible();
  return loc.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, color: cs.color, h: el.getBoundingClientRect().height, appearance: cs.appearance || cs.webkitAppearance, bgImage: cs.backgroundImage, theme: document.documentElement.getAttribute("data-theme") };
  });
}

// Most common pixel color inside the element, i.e. what is actually painted as its background.
async function renderedBg(page, selector) {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded();
  const buf = await loc.screenshot();
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const cnt = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = d[i] + "," + d[i + 1] + "," + d[i + 2]; cnt.set(k, (cnt.get(k) || 0) + 1); }
    return [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
  }, buf.toString("base64"));
}

async function expectMatchesInput(page, selectSel, inputSel, label) {
  const sel = await info(page, selectSel);
  const inp = await info(page, inputSel);
  expect(sel.theme, label + " dark theme active").toBe("dark");
  expect(sel.appearance, label + " appearance").toBe("none");
  expect(sel.bg, label + " computed background vs input " + inp.bg).toBe(inp.bg);
  expect(luminance(parseRgb(sel.bg)), label + " background is dark").toBeLessThan(0.2);
  expect(sel.color, label + " text color vs input " + inp.color).toBe(inp.color);
  const ratio = contrast(parseRgb(sel.color), parseRgb(sel.bg));
  expect(ratio, label + " contrast " + ratio.toFixed(2)).toBeGreaterThanOrEqual(4.5);
  const painted = await renderedBg(page, selectSel);
  const paintedInput = await renderedBg(page, inputSel);
  expect(painted, label + " rendered background " + painted + " vs input " + paintedInput).toEqual(paintedInput);
  const paintedRatio = contrast(parseRgb(sel.color), painted);
  expect(paintedRatio, label + " rendered contrast " + paintedRatio.toFixed(2)).toBeGreaterThanOrEqual(4.5);
  expect(Math.abs(sel.h - inp.h), label + " height " + sel.h + " vs input " + inp.h).toBeLessThanOrEqual(2);
  expect(sel.bgImage, label + " custom chevron").toContain("data:image/svg+xml");
}

test.describe("Select dark styling (WebKit, 390px, dark theme)", () => {
  let browser;
  test.beforeAll(async () => { browser = await webkit.launch(); });
  test.afterAll(async () => { if (browser) await browser.close(); });

  async function phonePage() {
    const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, colorScheme: "dark", serviceWorkers: "block" });
    const page = await ctx.newPage();
    await stubFirebase(page);
    return page;
  }

  test("event form: ministry, Repeat and Ends selects match the Title input", async () => {
    const page = await phonePage();
    await page.goto("/calendar.html");
    await page.locator("#event-date").waitFor({ state: "visible", timeout: 15_000 });
    await page.selectOption("#recur-freq", "weekly");
    await page.selectOption("#recur-end", "until");
    await expect(page.locator("#recur-end")).toBeVisible();
    for (const s of ["#event-ministry", "#recur-freq", "#recur-end"]) await expectMatchesInput(page, s, "#event-title", "event " + s);
    await page.context().close();
  });

  test("admin: Role and Approval Status selects match the Name input", async () => {
    const page = await phonePage();
    await page.goto("/admin.html");
    await page.locator("#role-qa-member").waitFor({ timeout: 15_000 });
    for (const s of ["#role-qa-member", "#approved-qa-member"]) await expectMatchesInput(page, s, "#name-qa-member", "admin " + s);
    await page.context().close();
  });

  test("other forms: music groups, soul winning and photo gallery selects match their text inputs", async () => {
    const page = await phonePage();
    await page.goto("/music-groups.html");
    await page.locator("#songLeadSelect").waitFor({ timeout: 15_000 });
    await expectMatchesInput(page, "#songLeadSelect", "#groupName", "music groups song lead");
    await page.goto("/soul-winning.html");
    await page.locator("#leadStatus").waitFor({ timeout: 15_000 });
    await expectMatchesInput(page, "#leadStatus", "#leadName", "soul winning status");
    await page.goto("/upload-photos.html");
    await page.locator("#eventFilter").waitFor({ timeout: 15_000 });
    const filter = await info(page, "#eventFilter");
    expect(filter.appearance).toBe("none");
    expect(luminance(await renderedBg(page, "#eventFilter"))).toBeLessThan(0.2);
    await page.context().close();
  });
});
