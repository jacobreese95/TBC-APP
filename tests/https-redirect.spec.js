// HTTPS redirect + _headers parity after run_worker_first: true (every path goes through worker.js).
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

// Expected values come from TBC-APP/_headers itself, so the test tracks the file.
function expectedFromHeadersFile() {
  const text = fs.readFileSync(path.resolve(__dirname, "../TBC-APP/_headers"), "utf8");
  const out = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s+([A-Za-z-]+):\s*(.+?)\s*$/);
    if (m) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

test("full _headers set is present on /, /admin and static assets when served through the Worker (https)", async ({ request }) => {
  const expected = expectedFromHeadersFile();
  expect(Object.keys(expected).sort()).toEqual([
    "content-security-policy", "permissions-policy", "referrer-policy",
    "strict-transport-security", "x-content-type-options", "x-frame-options",
  ]);
  expect(expected["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
  for (const p of ["/", "/admin", "/style.css", "/app.js", "/sw.js", "/manifest.json"]) {
    const res = await request.get(p, { headers: { "CF-Visitor": '{"scheme":"https"}' }, maxRedirects: 0 });
    expect(res.status(), p).toBe(200);
    for (const [name, value] of Object.entries(expected)) {
      expect(res.headers()[name], p + " " + name).toBe(value);
    }
  }
});

test("plain http (CF-Visitor http) gets 301 on /, /admin, assets and /api; localhost without headers is untouched", async ({ request, baseURL }) => {
  const port = new URL(baseURL).port;
  for (const p of ["/", "/admin", "/style.css?v=1", "/api/health"]) {
    const res = await request.get(p, { headers: { "CF-Visitor": '{"scheme":"http"}', "X-Forwarded-Proto": "https" }, maxRedirects: 0 });
    expect(res.status(), p).toBe(301);
    expect(res.headers()["location"], p).toBe("https://127.0.0.1:" + port + p);
  }
  for (const p of ["/", "/admin"]) {
    const res = await request.get(p, { maxRedirects: 0 });
    expect(res.status(), p + " localhost exempt").toBe(200);
  }
});
