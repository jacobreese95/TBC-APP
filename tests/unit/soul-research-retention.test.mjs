import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleResearch, sweepResearchRetention } from '../../TBC-APP/soul-research.js';
import worker from '../../TBC-APP/worker.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const here = path.dirname(fileURLToPath(import.meta.url));
let DatabaseSync = null;
let sqliteSkip = '';
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (e) {
  sqliteSkip = 'node:sqlite is unavailable in this Node runtime';
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function signedToken(sub, nowMs) {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const now = Math.floor((nowMs || Date.now()) / 1000);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  jwk.kid = 'LOADTEST-kid';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    aud: 'tbc-app-60125',
    iss: 'https://securetoken.google.com/tbc-app-60125',
    sub,
    iat: now - 10,
    exp: now + 600,
    auth_time: now - 10,
  }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(header + '.' + payload));
  return { token: header + '.' + payload + '.' + b64url(sig), jwk };
}

function firestoreDoc(fields) {
  const out = {};
  Object.keys(fields).forEach((key) => {
    const value = fields[key];
    if (typeof value === 'boolean') out[key] = { booleanValue: value };
    else if (Array.isArray(value)) out[key] = { arrayValue: { values: value.map((item) => ({ stringValue: item })) } };
    else out[key] = { stringValue: String(value) };
  });
  return { fields: out };
}

const PROFILES = {
  'LOADTEST-member': { role: 'member', approved: true, leaderOf: [] },
  'LOADTEST-leader': { role: 'leader', approved: true, leaderOf: ['Soul Winning'] },
  'LOADTEST-other-leader': { role: 'leader', approved: true, leaderOf: ['Soul Winning'] },
  'LOADTEST-admin': { role: 'admin', approved: true, leaderOf: [] },
};

function firestoreFetch(visits) {
  return async (url) => {
    const href = String(url);
    if (href.includes('/visits')) {
      return new Response(JSON.stringify({
        documents: (visits || []).map((outcome, index) => ({
          name: 'projects/tbc-app-60125/databases/(default)/documents/soulWinningHouses/LOADTEST-house/visits/LOADTEST-visit-' + index,
          fields: firestoreDoc({ outcome }).fields,
        })),
      }), { status: 200 });
    }
    const id = decodeURIComponent(href.split('/').pop().split('?')[0]);
    if (href.includes('/users/')) {
      const profile = PROFILES[id];
      if (!profile) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify(firestoreDoc(profile)), { status: 200 });
    }
    if (href.includes('/soulWinningHouses/')) {
      return new Response(JSON.stringify(firestoreDoc({ territoryIds: ['LOADTEST-area-1'], assignedUids: ['LOADTEST-member', 'LOADTEST-leader'] })), { status: 200 });
    }
    if (href.includes('/soulWinningTerritories/LOADTEST-area-1')) {
      return new Response(JSON.stringify(firestoreDoc({ assignedUids: ['LOADTEST-member', 'LOADTEST-leader'] })), { status: 200 });
    }
    if (href.includes('/soulWinningTerritories/')) {
      return new Response(JSON.stringify(firestoreDoc({ assignedUids: ['LOADTEST-other-leader'] })), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
}

function d1(sqlite) {
  function statement(sql, args) {
    return {
      sql,
      args: args || [],
      bind(...next) { return statement(sql, next); },
      async first() { return sqlite.prepare(sql).get(...(args || [])) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...(args || [])) }; },
      async run() {
        const result = sqlite.prepare(sql).run(...(args || []));
        return { success: true, meta: { changes: result.changes } };
      },
    };
  }
  return {
    prepare(sql) { return statement(sql); },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const item of statements) out.push(await item.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function openDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.resolve(here, '../../migrations/0001_soul_research.sql'), 'utf8'));
  sqlite.exec(fs.readFileSync(path.resolve(here, '../../migrations/0002_soul_research_append_only.sql'), 'utf8'));
  sqlite.exec(fs.readFileSync(path.resolve(here, '../../migrations/0003_soul_research_retention.sql'), 'utf8'));
  return { sqlite, db: d1(sqlite) };
}

function seedNote(sqlite, expiresAt) {
  sqlite.prepare('INSERT INTO research_notes (id, house_id, territory_id, summary, status, contains_minor, created_at, created_by, expires_at, keep_state) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)')
    .run('LOADTEST-note', 'LOADTEST-house', 'LOADTEST-area-1', 'LOADTEST public listing', 'draft', '2026-01-01T00:00:00.000Z', 'bot', expiresAt, 'none');
}

let ipSeq = 20;
async function call(pathname, method, uid, db, visits, now) {
  const signed = await signedToken(uid, now);
  ipSeq += 1;
  return handleResearch(new Request('https://app.example' + pathname, {
    method: method || 'GET',
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.' + ipSeq },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, {
    now,
    fetchJwks: async () => ({ keys: [signed.jwk] }),
    fetchImpl: firestoreFetch(visits),
  });
}

test('research retention transitions', { skip: sqliteSkip || false }, async () => {
  if (!DatabaseSync) {
    console.log('SKIP retention test: node:sqlite is unavailable in this Node runtime');
    return;
  }
  const created = Date.parse('2026-02-01T00:00:00.000Z');
  const day = 24 * 60 * 60 * 1000;

  {
    const { sqlite, db } = openDb();
    seedNote(sqlite, new Date(created + 30 * day).toISOString());
    const first = await sweepResearchRetention({ RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, created + 31 * day);
    const second = await sweepResearchRetention({ RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, created + 31 * day);
    assert.equal(first.expired, 1);
    assert.equal(second.expired, 0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM research_notes').get().n, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM research_audit WHERE action = 'expired'").get().n, 1);
  }

  {
    const { sqlite, db } = openDb();
    seedNote(sqlite, new Date(created + 30 * day).toISOString());
    const blocked = await call('/api/research/notes/LOADTEST-note/keep-request', 'POST', 'LOADTEST-member', db, ['no_contact'], created);
    assert.equal(blocked.status, 400);
    const asked = await call('/api/research/notes/LOADTEST-note/keep-request', 'POST', 'LOADTEST-member', db, ['talked_good'], created);
    assert.equal(asked.status, 201);
    const keepId = (await asked.json()).id;
    const note = sqlite.prepare('SELECT expires_at, keep_state FROM research_notes WHERE id = ?').get('LOADTEST-note');
    assert.equal(note.keep_state, 'pending');
    assert.equal(note.expires_at, new Date(created + 30 * day).toISOString());

    const outsider = await call('/api/research/keep-requests/' + keepId + '/approve', 'POST', 'LOADTEST-member', db, ['talked_good'], created);
    assert.equal(outsider.status, 403);
    const other = await call('/api/research/keep-requests/' + keepId + '/approve', 'POST', 'LOADTEST-other-leader', db, ['talked_good'], created);
    assert.equal(other.status, 403);

    const approvedAt = created + 2 * day;
    const approved = await call('/api/research/keep-requests/' + keepId + '/approve', 'POST', 'LOADTEST-leader', db, ['talked_good'], approvedAt);
    assert.equal(approved.status, 200);
    const kept = sqlite.prepare('SELECT expires_at, keep_state FROM research_notes WHERE id = ?').get('LOADTEST-note');
    assert.equal(kept.keep_state, 'kept');
    assert.equal(kept.expires_at, new Date(approvedAt + 30 * day).toISOString());
  }

  {
    const { sqlite, db } = openDb();
    seedNote(sqlite, new Date(created + 30 * day).toISOString());
    const asked = await call('/api/research/notes/LOADTEST-note/keep-request', 'POST', 'LOADTEST-member', db, ['follow_up'], created);
    const keepId = (await asked.json()).id;
    const denied = await call('/api/research/keep-requests/' + keepId + '/deny', 'POST', 'LOADTEST-leader', db, ['follow_up'], created);
    assert.equal(denied.status, 200);
    assert.equal(sqlite.prepare('SELECT status FROM research_keep_requests WHERE id = ?').get(keepId).status, 'denied');
    assert.equal(sqlite.prepare('SELECT expires_at FROM research_notes WHERE id = ?').get('LOADTEST-note').expires_at, new Date(created + 30 * day).toISOString());
  }

  {
    const { sqlite, db } = openDb();
    seedNote(sqlite, new Date(created + 30 * day).toISOString());
    const asked = await call('/api/research/notes/LOADTEST-note/keep-request', 'POST', 'LOADTEST-member', db, ['talked_bad'], created);
    const keepId = (await asked.json()).id;
    await sweepResearchRetention({ RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, created + 31 * day);
    assert.equal(sqlite.prepare('SELECT status FROM research_keep_requests WHERE id = ?').get(keepId).status, 'expired');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM research_notes').get().n, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM research_audit WHERE action = 'request_expired'").get().n, 1);
  }

  {
    const { sqlite, db } = openDb();
    const expires = new Date(created + 30 * day).toISOString();
    seedNote(sqlite, expires);
    const promptAt = created + 24 * day;
    const sweep = await sweepResearchRetention({ RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, promptAt);
    assert.equal(sweep.prompted, 1);
    const again = await sweepResearchRetention({ RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, promptAt);
    assert.equal(again.prompted, 0);
    const due = await call('/api/research/keep-due', 'GET', 'LOADTEST-leader', db, ['talked_good'], promptAt);
    const body = await due.json();
    assert.equal(body.items.some((item) => item.text === 'Keep this research or let it go?'), true);
    const keptAt = promptAt + day;
    const kept = await call('/api/research/notes/LOADTEST-note/keep', 'POST', 'LOADTEST-leader', db, ['talked_good'], keptAt);
    assert.equal(kept.status, 200);
    assert.equal(sqlite.prepare('SELECT expires_at FROM research_notes WHERE id = ?').get('LOADTEST-note').expires_at, new Date(keptAt + 30 * day).toISOString());
  }

  {
    const { sqlite, db } = openDb();
    seedNote(sqlite, new Date(created + 30 * day).toISOString());
    const gone = await call('/api/research/notes/LOADTEST-note/let-go', 'POST', 'LOADTEST-leader', db, ['talked_good'], created + 24 * day);
    assert.equal(gone.status, 200);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM research_notes').get().n, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM research_audit WHERE action = 'let_go'").get().n, 1);
  }

  {
    const { sqlite, db } = openDb();
    seedNote(sqlite, new Date(created + 30 * day).toISOString());
    await sweepResearchRetention({ RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, created + 24 * day);
    await sweepResearchRetention({ RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, created + 31 * day);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM research_notes').get().n, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM research_audit WHERE action = 'expired'").get().n, 1);
  }

  const off = await sweepResearchRetention({ RESEARCH_ENABLED: 'false', SOUL_RESEARCH_DB: {} }, Date.now());
  assert.equal(off.skipped, true);
  const missing = await sweepResearchRetention({ RESEARCH_ENABLED: 'true' }, Date.now());
  assert.equal(missing.skipped, true);

  const waits = [];
  await worker.scheduled({ scheduledTime: Date.now() }, {}, { waitUntil(promise) { waits.push(promise); } });
  await Promise.all(waits);
});

test('research stays harmless when D1 is bound, tables are missing, and the flag is off', async () => {
  const broken = {
    prepare() { throw new Error('no such table: research_notes'); },
    batch() { throw new Error('no such table: research_notes'); },
  };
  const env = { SOUL_RESEARCH_DB: broken };
  const paths = ['/api/research/notes?houseId=LOADTEST-house', '/api/research/keep-due', '/api/research/notes/LOADTEST-note/keep-request'];
  for (const path of paths) {
    const res = await worker.fetch(new Request('https://tbc-app.jacobreese95.workers.dev' + path, {
      method: path.endsWith('keep-request') ? 'POST' : 'GET',
    }), env, {});
    assert.equal(res.status, 503, path);
    assert.deepEqual(await res.json(), { error: 'research disabled' });
  }
  const sweep = await sweepResearchRetention(env, Date.now());
  assert.equal(sweep.skipped, true);
  const waits = [];
  await worker.scheduled({ scheduledTime: Date.now() }, env, { waitUntil(promise) { waits.push(promise); } });
  const results = await Promise.all(waits);
  assert.equal(results[0] && results[0].configured, false);
});
