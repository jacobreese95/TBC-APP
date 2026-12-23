// Worker stub for /api/map/* : 503 until an R2 binding exists. No live R2 calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const worker = (await import(path.resolve(here, '../../TBC-APP/worker.js'))).default;

const get = (p, env = {}, method = 'GET') =>
  worker.fetch(new Request('https://app.example' + p, { method }), env, {});

test('/api/map returns 503 with a not-configured message when no R2 binding exists', async () => {
  for (const p of ['/api/map', '/api/map/', '/api/map/wichita.pmtiles']) {
    const r = await get(p);
    assert.equal(r.status, 503, p);
    const body = await r.json();
    assert.equal(body.configured, false);
    assert.match(String(body.error), /not configured/i);
  }
});

test('/api/map rejects non-GET methods', async () => {
  const r = await get('/api/map/wichita.pmtiles', {}, 'POST');
  assert.equal(r.status, 405);
});
