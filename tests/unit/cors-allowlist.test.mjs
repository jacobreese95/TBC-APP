// CORS allowlist unit tests for TBC-APP/worker.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const worker = (await import(path.resolve(here, '../../TBC-APP/worker.js'))).default;

const ALLOWED = [
  'https://tbc-app.jacobreese95.workers.dev',
  'https://tbc-website.jacobreese95.workers.dev',
  'https://tbc-academy.jacobreese95.workers.dev',
  'https://generation-one.jacobreese95.workers.dev',
  'https://tbcwichita.com',
  'https://www.tbcwichita.com',
  'https://generationoneict.com',
  'https://www.generationoneict.com',
];

const DISALLOWED = [
  'https://evil.example',
  'https://tbc-app.jacobreese95.workers.dev.evil.example',
  'http://tbcwichita.com',
  'null',
];

test('CORS: /api/push/send OPTIONS echoes allowed origins with Vary: Origin and omits disallowed origins', async () => {
  for (const origin of ALLOWED) {
    const res = await worker.fetch(new Request('https://tbc-app.jacobreese95.workers.dev/api/push/send', {
      method: 'OPTIONS',
      headers: { Origin: origin },
    }), {}, {});
    assert.equal(res.status, 204, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), origin, origin);
    assert.equal(res.headers.get('vary'), 'Origin', origin);
  }
  for (const origin of DISALLOWED) {
    const res = await worker.fetch(new Request('https://tbc-app.jacobreese95.workers.dev/api/push/send', {
      method: 'OPTIONS',
      headers: { Origin: origin },
    }), {}, {});
    assert.equal(res.status, 204, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), null, origin);
    assert.equal(res.headers.get('vary'), 'Origin', origin);
  }
});

test('CORS: non-public /api/* routes omit ACAO for disallowed origins and echo allowed origins', async () => {
  const routes = [
    ['/api/health', 'GET'],
    ['/api/push/status', 'GET'],
    ['/api/webster1828/', 'GET'],
    ['/api/push/send', 'POST'],
    ['/api/push/run-reminders', 'POST'],
    ['/api/youtube/search', 'GET'],
  ];
  for (const [p, method] of routes) {
    const bad = await worker.fetch(new Request('https://tbc-app.jacobreese95.workers.dev' + p, {
      method,
      headers: { Origin: 'https://evil.example' },
    }), {}, {});
    assert.equal(bad.headers.get('access-control-allow-origin'), null, p + ' bad origin');
    assert.equal(bad.headers.get('vary'), 'Origin', p + ' bad vary');

    const ok = await worker.fetch(new Request('https://tbc-app.jacobreese95.workers.dev' + p, {
      method,
      headers: { Origin: 'https://tbcwichita.com' },
    }), {}, {});
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://tbcwichita.com', p + ' ok origin');
    assert.equal(ok.headers.get('vary'), 'Origin', p + ' ok vary');
  }
});

test('CORS: /api/public-events keeps Access-Control-Allow-Origin: * as a public read-only feed', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const res = await worker.fetch(new Request('https://tbc-app.jacobreese95.workers.dev/api/public-events', {
      headers: { Origin: 'https://tbc-website.jacobreese95.workers.dev' },
    }), {}, {});
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
  } finally {
    globalThis.fetch = origFetch;
  }
});
