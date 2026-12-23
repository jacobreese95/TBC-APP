// Security hardening (D-3 headers + D-5 malformed %-encoded path) against the real Worker.
const { test, expect } = require("@playwright/test");
const { stubYoutubeProxy } = require("./smoke-helpers");

function expectSecurityHeaders(headers, label) {
  expect(headers["content-security-policy"], label + " CSP").toContain("default-src 'self'");
  expect(headers["content-security-policy"], label + " frame-ancestors").toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"], label + " no unsafe-eval").not.toContain("'unsafe-eval'");
  expect(headers["strict-transport-security"], label + " HSTS").toBe("max-age=31536000; includeSubDomains");
  expect(headers["x-content-type-options"], label + " nosniff").toBe("nosniff");
  expect(headers["referrer-policy"], label + " Referrer-Policy").toBe("strict-origin-when-cross-origin");
  expect(headers["permissions-policy"], label + " Permissions-Policy").toContain("camera=()");
  expect(headers["x-frame-options"], label + " X-Frame-Options").toBe("DENY");
}

test("D-3: security headers are present on HTML, static assets, and /api responses", async ({ request }) => {
  for (const path of ["/index.html", "/admin.html", "/sermons.html", "/soul-winning.html", "/style.css", "/app.js"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expectSecurityHeaders(res.headers(), path);
  }

  for (const apiPath of ["/api/health", "/api/push/status"]) {
    const res = await request.get(apiPath);
    expect(res.status(), apiPath).toBe(200);
    expect(res.headers()["x-content-type-options"], apiPath).toBe("nosniff");
  }
});

test("D-5: malformed %-encoded /api/webster1828 path returns 400 with nosniff", async ({ request }) => {
  for (const bad of ["/api/webster1828/%E0%A4%A", "/api/webster1828/%ZZ"]) {
    const res = await request.get(bad);
    expect(res.status(), bad).toBe(400);
    expect(res.headers()["x-content-type-options"], bad).toBe("nosniff");
    expect(await res.json()).toEqual({ error: "Missing or invalid word" });
  }
});

const CSP_PAGES = [
  { name: "home", path: "/index.html" },
  { name: "calendar", path: "/calendar.html" },
  { name: "messages", path: "/messages.html" },
  { name: "chat", path: "/chat.html" },
  { name: "sermons", path: "/sermons.html", stubYt: true },
  { name: "admin", path: "/admin.html" },
  { name: "soul-winning", path: "/soul-winning.html" },
];

for (const pg of CSP_PAGES) {
  test(`D-3: no CSP violations on ${pg.name} (${pg.path})`, async ({ page }) => {
    const violations = [];
    const cspConsole = [];

    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__cspViolations.push({
          violatedDirective: e.violatedDirective,
          effectiveDirective: e.effectiveDirective,
          blockedURI: e.blockedURI,
          sourceFile: e.sourceFile,
        });
      });
    });

    page.on("console", (msg) => {
      const text = msg.text();
      if (/content security policy|refused to (load|execute|connect|frame|apply)/i.test(text)) {
        cspConsole.push(text);
      }
    });

    if (pg.stubYt) {
      await stubYoutubeProxy(page, "ok");
    }

    await page.goto(pg.path, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);

    const captured = await page.evaluate(() => window.__cspViolations || []);
    violations.push(...captured);

    expect(violations, `securitypolicyviolation on ${pg.path}`).toEqual([]);
    expect(cspConsole, `CSP console errors on ${pg.path}`).toEqual([]);
  });
}
