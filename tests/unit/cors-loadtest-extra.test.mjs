// Additions on top of the Security bot's cors-allowlist tests: localhost dev origins and
// OPTIONS preflight on every /api/* route (fix/security-cors-loadtest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const worker = (await import(path.resolve(here, '../../TBC-APP/worker.js'))).default;
const APP = 'https://tbc-app.jacobreese95.workers.dev';
const call = (p, method, origin, env = {}) => worker.fetch(new Request(APP + p, { method, headers: origin ? { Origin: origin } : {} }), env, {});
const DEV = { ALLOW_DEV_ORIGINS: '1' };

test('CORS: with ALLOW_DEV_ORIGINS=1, localhost / 127.0.0.1 / [::1] dev origins (any port) are echoed with Vary: Origin', async () => {
  for (const o of ['http://localhost:8787', 'http://127.0.0.1:4173', 'http://localhost', 'http://[::1]:8787']) {
    const res = await call('/api/health', 'GET', o, DEV);
    assert.equal(res.headers.get('access-control-allow-origin'), o, o);
    assert.equal(res.headers.get('vary'), 'Origin', o);
  }
  for (const o of ['https://localhost:8787', 'http://localhost.evil.example', 'http://127.0.0.1.evil.example']) {
    const res = await call('/api/health', 'GET', o, DEV);
    assert.equal(res.headers.get('access-control-allow-origin'), null, o);
  }
});

test('CORS: OPTIONS preflight on /api/* echoes allowed origins, omits disallowed, and public-events keeps *', async () => {
  for (const p of ['/api/health', '/api/push/status', '/api/webster1828/grace', '/api/youtube/search', '/api/push/run-reminders']) {
    const ok = await call(p, 'OPTIONS', 'https://tbc-website.jacobreese95.workers.dev');
    assert.equal(ok.status, 204, p);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://tbc-website.jacobreese95.workers.dev', p);
    assert.equal(ok.headers.get('vary'), 'Origin', p);
    assert.ok(ok.headers.get('access-control-allow-methods'), p);
    const bad = await call(p, 'OPTIONS', 'https://evil.example');
    assert.equal(bad.status, 204, p);
    assert.equal(bad.headers.get('access-control-allow-origin'), null, p);
    assert.equal(bad.headers.get('vary'), 'Origin', p);
  }
  const pub = await call('/api/public-events', 'OPTIONS', 'https://evil.example');
  assert.equal(pub.status, 204);
  assert.equal(pub.headers.get('access-control-allow-origin'), '*');
  const push = await call('/api/push/send', 'OPTIONS', 'http://localhost:8787', DEV);
  assert.equal(push.status, 204);
  assert.equal(push.headers.get('access-control-allow-origin'), 'http://localhost:8787');
});

test('CORS: disallowed origin gets no ACAO on /api/health; allowed origin is echoed; no Origin header still works', async () => {
  assert.equal((await call('/api/health', 'GET', 'https://evil.example')).headers.get('access-control-allow-origin'), null);
  assert.equal((await call('/api/health', 'GET', 'https://tbc-academy.jacobreese95.workers.dev')).headers.get('access-control-allow-origin'), 'https://tbc-academy.jacobreese95.workers.dev');
  assert.equal((await call('/api/health', 'GET')).status, 200);
});

test('CORS: /api/public-events keeps * on the unconfigured fallback response too', async () => {
  const res = await call('/api/public-events', 'GET', 'https://tbc-website.jacobreese95.workers.dev');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});

const DEV_ORIGINS = ['http://localhost:8787', 'http://127.0.0.1:4173', 'http://localhost', 'http://[::1]:8787'];
const PROD_ORIGINS = [
  'https://tbc-app.jacobreese95.workers.dev',
  'https://tbc-website.jacobreese95.workers.dev',
  'https://tbc-academy.jacobreese95.workers.dev',
  'https://generation-one.jacobreese95.workers.dev',
  'https://tbcwichita.com',
  'https://www.tbcwichita.com',
  'https://generationoneict.com',
  'https://www.generationoneict.com',
];

test('CORS: without ALLOW_DEV_ORIGINS (production), localhost / 127.0.0.1 / [::1] get no ACAO on every /api/* route', async () => {
  const routes = [['/api/health', 'GET'], ['/api/push/status', 'GET'], ['/api/webster1828/grace', 'GET'], ['/api/youtube/search', 'GET'], ['/api/push/run-reminders', 'POST'], ['/api/push/send', 'OPTIONS'], ['/api/health', 'OPTIONS']];
  for (const env of [{}, { ALLOW_DEV_ORIGINS: 'true' }, { ALLOW_DEV_ORIGINS: '0' }]) {
    for (const [p, method] of routes) {
      for (const o of DEV_ORIGINS) {
        const res = await worker.fetch(new Request(APP + p, { method, headers: { Origin: o } }), env, {});
        assert.equal(res.headers.get('access-control-allow-origin'), null, `${p} ${method} ${o} env=${JSON.stringify(env)}`);
        assert.equal(res.headers.get('vary'), 'Origin', `${p} vary`);
      }
    }
  }
});

test('CORS: /api/map and /api/research use the same ALLOW_DEV_ORIGINS gate as other /api routes', async () => {
  const routes = [['/api/map', 'GET'], ['/api/map/wichita.pmtiles', 'GET'], ['/api/research/notes', 'GET'], ['/api/map', 'OPTIONS'], ['/api/research', 'OPTIONS']];
  const dev = 'http://localhost:8787';
  for (const [p, method] of routes) {
    const allowed = await worker.fetch(new Request(APP + p, { method, headers: { Origin: dev } }), DEV, {});
    assert.equal(allowed.headers.get('access-control-allow-origin'), dev, `${p} ${method} with ALLOW_DEV_ORIGINS`);
    assert.equal(allowed.headers.get('vary'), 'Origin', `${p} ${method} vary`);
    for (const env of [{}, { ALLOW_DEV_ORIGINS: 'true' }, { ALLOW_DEV_ORIGINS: '0' }]) {
      const blocked = await worker.fetch(new Request(APP + p, { method, headers: { Origin: dev } }), env, {});
      assert.equal(blocked.headers.get('access-control-allow-origin'), null, `${p} ${method} env=${JSON.stringify(env)}`);
    }
    const prod = await worker.fetch(new Request(APP + p, { method, headers: { Origin: APP } }), {}, {});
    assert.equal(prod.headers.get('access-control-allow-origin'), APP, `${p} ${method} production origin`);
  }
});

test('CORS: production origins are echoed and public-events stays *, with or without ALLOW_DEV_ORIGINS', async () => {
  for (const env of [{}, DEV]) {
    for (const o of PROD_ORIGINS) {
      for (const [p, method] of [['/api/health', 'GET'], ['/api/push/status', 'GET'], ['/api/push/send', 'OPTIONS'], ['/api/health', 'OPTIONS']]) {
        const res = await worker.fetch(new Request(APP + p, { method, headers: { Origin: o } }), env, {});
        assert.equal(res.headers.get('access-control-allow-origin'), o, `${p} ${o}`);
      }
    }
    const evil = await worker.fetch(new Request(APP + '/api/health', { headers: { Origin: 'https://evil.example' } }), env, {});
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
    for (const o of ['https://evil.example', 'http://localhost:8787']) {
      const pub = await worker.fetch(new Request(APP + '/api/public-events', { headers: { Origin: o } }), env, {});
      assert.equal(pub.headers.get('access-control-allow-origin'), '*', `public-events ${o}`);
      const pre = await worker.fetch(new Request(APP + '/api/public-events', { method: 'OPTIONS', headers: { Origin: o } }), env, {});
      assert.equal(pre.headers.get('access-control-allow-origin'), '*', `public-events OPTIONS ${o}`);
    }
  }
});
