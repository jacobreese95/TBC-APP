// Plain HTTP -> HTTPS 301 redirect (worker.js httpsRedirect / isPlainHttp), D-3 follow-up.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = await import(path.resolve(here, '../../TBC-APP/worker.js'));
const worker = mod.default;
const { isPlainHttp } = mod;
const HOST = 'tbc-app.jacobreese95.workers.dev';

function makeEnv() {
  const calls = [];
  return { calls, ASSETS: { async fetch(req) { calls.push(req.url); return new Response('asset', { status: 200, headers: { 'X-From-Assets': '1' } }); } } };
}
const req = (url, headers = {}, method = 'GET') => new Request(url, { headers, method });

describe('HTTP -> HTTPS redirect', () => {
  test('plain http:// is redirected with 301 to https, keeping path and query', async () => {
    for (const p of ['/', '/admin', '/admin.html?tab=users&x=1', '/calendar.html?view=week']) {
      const env = makeEnv();
      const res = await worker.fetch(req('http://' + HOST + p), env, {});
      assert.equal(res.status, 301, p);
      assert.equal(res.headers.get('location'), 'https://' + HOST + p, p);
      assert.equal(env.calls.length, 0, 'assets not fetched over http');
    }
  });

  test('plain http:// /api requests are redirected too', async () => {
    const res = await worker.fetch(req('http://' + HOST + '/api/health?a=b'), makeEnv(), {});
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), 'https://' + HOST + '/api/health?a=b');
  });

  test('HEAD over http is redirected', async () => {
    const res = await worker.fetch(req('http://' + HOST + '/admin', {}, 'HEAD'), makeEnv(), {});
    assert.equal(res.status, 301);
  });

  test('https:// is not redirected; pages go to ASSETS and /api/health is served', async () => {
    const env = makeEnv();
    const res = await worker.fetch(req('https://' + HOST + '/admin'), env, {});
    assert.equal(res.status, 200);
    assert.deepEqual(env.calls, ['https://' + HOST + '/admin']);
    const h = await worker.fetch(req('https://' + HOST + '/api/health'), makeEnv(), {});
    assert.equal(h.status, 200);
    assert.equal((await h.json()).ok, true);
  });

  test('CF-Visitor {"scheme":"http"} redirects even when the URL says https', async () => {
    const res = await worker.fetch(req('https://' + HOST + '/admin?x=1', { 'CF-Visitor': '{"scheme":"http"}' }), makeEnv(), {});
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), 'https://' + HOST + '/admin?x=1');
  });

  test('CF-Visitor is authoritative over X-Forwarded-Proto (no redirect loop)', async () => {
    const a = req('https://' + HOST + '/', { 'CF-Visitor': '{"scheme":"https"}', 'X-Forwarded-Proto': 'http' });
    assert.equal(isPlainHttp(a), false);
    const env = makeEnv();
    assert.equal((await worker.fetch(a, env, {})).status, 200);
    assert.equal(env.calls.length, 1);
    const b = req('https://' + HOST + '/', { 'CF-Visitor': '{"scheme":"http"}', 'X-Forwarded-Proto': 'https' });
    assert.equal(isPlainHttp(b), true);
  });

  test('X-Forwarded-Proto is used only when CF-Visitor is absent or malformed; otherwise url.protocol', async () => {
    assert.equal(isPlainHttp(req('https://' + HOST + '/', { 'X-Forwarded-Proto': 'http' })), true);
    assert.equal(isPlainHttp(req('https://' + HOST + '/', { 'CF-Visitor': 'not-json', 'X-Forwarded-Proto': 'http' })), true);
    assert.equal(isPlainHttp(req('https://' + HOST + '/', { 'CF-Visitor': 'not-json' })), false);
    assert.equal(isPlainHttp(req('http://' + HOST + '/')), true);
    assert.equal(isPlainHttp(req('https://' + HOST + '/')), false);
  });

  test('localhost / 127.0.0.1 / [::1] are exempt unless a header simulates http', async () => {
    for (const h of ['localhost:8787', '127.0.0.1:8787', '[::1]:8787']) {
      const env = makeEnv();
      const r0 = req('http://' + h + '/admin');
      assert.equal(isPlainHttp(r0), false, h);
      assert.equal((await worker.fetch(r0, env, {})).status, 200, h);
      assert.equal(env.calls.length, 1, h);
      const sim = await worker.fetch(req('http://' + h + '/admin?q=2', { 'CF-Visitor': '{"scheme":"http"}' }), makeEnv(), {});
      assert.equal(sim.status, 301, h);
      assert.equal(sim.headers.get('location'), 'https://' + h + '/admin?q=2', h);
      assert.equal(isPlainHttp(req('http://' + h + '/', { 'CF-Visitor': '{"scheme":"https"}', 'X-Forwarded-Proto': 'http' })), false, h);
    }
  });
});
