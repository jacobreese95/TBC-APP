// Worker YouTube proxy (/api/youtube/...): endpoint + parameter whitelist, server-side key,
// key never echoed, generic error bodies. Mocked fetch only; the "key" is a fake string.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const worker = (await import(path.resolve(here, '../../TBC-APP/worker.js'))).default;
const FAKE_KEY = 'FAKE-SERVER-KEY-do-not-echo';

function mockFetch(handler) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => { const url = String(input); calls.push(url); return handler(url, init); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}
const okJson = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });
const get = (p, env = { YOUTUBE_API_KEY: FAKE_KEY }, method = 'GET') => worker.fetch(new Request('https://app.example' + p, { method }), env, {});

test('proxy forwards allowed endpoints with the server key and drops a client key', async () => {
  const m = mockFetch(() => okJson({ items: [] }));
  try {
    for (const p of ['/api/youtube/search?part=snippet&channelId=UC1&eventType=completed&type=video&order=date&maxResults=25',
      '/api/youtube/videos?part=snippet,liveStreamingDetails&id=a,b',
      '/api/youtube/playlistItems?part=snippet&playlistId=PL1',
      '/api/youtube/channels?part=snippet&id=UC1',
      '/api/youtube/search?part=snippet&key=client-key']) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.ok(!(await r.text()).includes(FAKE_KEY));
    }
    assert.equal(m.calls.length, 5);
    m.calls.forEach(u => { assert.ok(u.includes('key=' + FAKE_KEY)); assert.ok(!u.includes('client-key')); });
  } finally { m.restore(); }
});

test('proxy refuses endpoints and parameters outside the whitelist', async () => {
  const m = mockFetch(() => okJson({ items: [] }));
  try {
    for (const p of ['/api/youtube/playlists?part=snippet', '/api/youtube/commentThreads?part=snippet', '/api/youtube/', '/api/youtube/search/extra?part=snippet',
      '/api/youtube/search?part=snippet&callback=x', '/api/youtube/videos?part=snippet&fields=x']) {
      const r = await get(p);
      assert.equal(r.status, 400, p);
    }
    assert.equal((await get('/api/youtube/search?part=snippet', undefined, 'POST')).status, 405);
    assert.equal(m.calls.length, 0, 'nothing forwarded');
  } finally { m.restore(); }
});

test('proxy without a configured key returns 503 without calling Google', async () => {
  const m = mockFetch(() => okJson({}));
  try {
    const r = await get('/api/youtube/search?part=snippet', {});
    assert.equal(r.status, 503);
    assert.equal(m.calls.length, 0);
  } finally { m.restore(); }
});

test('upstream 403 becomes a generic body that never echoes the key or Google details', async () => {
  const m = mockFetch((u) => new Response(JSON.stringify({ error: { code: 403, message: 'PERMISSION_DENIED key ' + FAKE_KEY, status: 'PERMISSION_DENIED' } }), { status: 403 }));
  const errs = []; const orig = console.error; console.error = (...a) => errs.push(a.join(' '));
  try {
    const r = await get('/api/youtube/search?part=snippet');
    assert.equal(r.status, 403);
    const text = await r.text();
    assert.ok(!text.includes(FAKE_KEY));
    assert.ok(!text.includes('PERMISSION_DENIED'));
    assert.equal(JSON.parse(text).error.message, 'YouTube is unavailable right now');
    errs.forEach(e => assert.ok(!e.includes(FAKE_KEY)));
  } finally { m.restore(); console.error = orig; }
});

test('network failure becomes a generic 502', async () => {
  const m = mockFetch(() => { throw new Error('connect failed to ' + FAKE_KEY); });
  const orig = console.error; console.error = () => {};
  try {
    const r = await get('/api/youtube/videos?part=snippet&id=a');
    assert.equal(r.status, 502);
    assert.ok(!(await r.text()).includes(FAKE_KEY));
  } finally { m.restore(); console.error = orig; }
});
