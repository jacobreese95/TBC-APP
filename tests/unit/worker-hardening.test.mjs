// Security hardening unit tests (D-3 security headers + D-5 malformed %-encoded paths).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const worker = (await import(path.resolve(here, '../../TBC-APP/worker.js'))).default;
const headersFile = fs.readFileSync(path.resolve(here, '../../TBC-APP/_headers'), 'utf8');

const req = (p, method = 'GET') => new Request('https://app.example' + p, { method });

test('D-5: malformed %-encoded path on /api/webster1828/ returns 400 with nosniff', async () => {
  for (const bad of ['/api/webster1828/%E0%A4%A', '/api/webster1828/%ZZ', '/api/webster1828/grace%2']) {
    const res = await worker.fetch(req(bad), {}, {});
    assert.equal(res.status, 400, bad);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', bad);
    const body = await res.json();
    assert.deepEqual(body, { error: 'Missing or invalid word' }, bad);
  }
});

test('D-3: /api responses include X-Content-Type-Options: nosniff', async () => {
  for (const p of ['/api/health', '/api/push/status', '/api/webster1828/']) {
    const res = await worker.fetch(req(p), {}, {});
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', p);
  }
  const notFound = await worker.fetch(req('/nonexistent-no-assets'), {}, {});
  assert.equal(notFound.status, 404);
  assert.equal(notFound.headers.get('x-content-type-options'), 'nosniff');
});

test('D-3: /api/youtube 200 response includes X-Content-Type-Options: nosniff', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ items: [] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const res = await worker.fetch(
      req('/api/youtube/search?part=snippet&channelId=UC1&type=video'),
      { YOUTUBE_API_KEY: 'FAKE-KEY' },
      {},
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('D-3: TBC-APP/_headers sets CSP, HSTS, nosniff, Referrer-Policy, Permissions-Policy, and frame-ancestors none', () => {
  assert.match(headersFile, /^\/\*\s*$/m);
  assert.match(headersFile, /Content-Security-Policy:\s*default-src 'self'/);
  assert.match(headersFile, /frame-ancestors 'none'/);
  assert.ok(!headersFile.includes("'unsafe-eval'"), 'CSP must not allow unsafe-eval');
  assert.match(headersFile, /Strict-Transport-Security:\s*max-age=31536000; includeSubDomains\s*$/m);
  assert.match(headersFile, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headersFile, /Referrer-Policy:\s*strict-origin-when-cross-origin/);
  assert.match(headersFile, /Permissions-Policy:\s*camera=\(\), microphone=\(\), geolocation=\(self\), payment=\(\), usb=\(\)/);
  assert.match(headersFile, /X-Frame-Options:\s*DENY/);
});
