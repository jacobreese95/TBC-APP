// CORS allowlist + public-events CORS through the real Worker (wrangler dev).
const { test, expect } = require("@playwright/test");

test("CORS: allowed origin echoed, disallowed omitted, localhost allowed, public-events stays *", async ({ request }) => {
  const allowed = "https://tbc-website.jacobreese95.workers.dev";
  for (const p of ["/api/health", "/api/push/status"]) {
    let r = await request.get(p, { headers: { Origin: allowed } });
    expect(r.headers()["access-control-allow-origin"], p).toBe(allowed);
    expect(r.headers()["vary"], p).toBe("Origin");
    r = await request.get(p, { headers: { Origin: "https://evil.example" } });
    expect(r.headers()["access-control-allow-origin"], p + " evil").toBeUndefined();
    expect(r.headers()["vary"], p + " evil vary").toBe("Origin");
    r = await request.get(p, { headers: { Origin: "http://localhost:1234" } });
    expect(r.headers()["access-control-allow-origin"], p + " localhost").toBe("http://localhost:1234");
  }
  const pre = await request.fetch("/api/health", { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "GET" } });
  expect(pre.status()).toBe(204);
  expect(pre.headers()["access-control-allow-origin"]).toBeUndefined();
  const pub = await request.get("/api/public-events", { headers: { Origin: allowed } });
  expect(pub.headers()["access-control-allow-origin"]).toBe("*");
  const pubEvil = await request.get("/api/public-events", { headers: { Origin: "https://evil.example" } });
  expect(pubEvil.headers()["access-control-allow-origin"]).toBe("*");
  const body = await pub.json();
  const titles = (body.events || []).map((e) => String(e.title || ""));
  expect(titles.filter((t) => /^\s*LOADTEST\b/i.test(t))).toEqual([]);
});
