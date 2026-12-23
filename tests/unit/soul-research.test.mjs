import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyFirebaseIdToken, isResearchLeader, handleResearch } from '../../TBC-APP/soul-research.js';

let DatabaseSync = null;
let sqliteSkip = '';
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (e) {
  sqliteSkip = 'node:sqlite is unavailable in this Node runtime';
}

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const here = path.dirname(fileURLToPath(import.meta.url));
const migration = path.resolve(here, '../../migrations/0001_soul_research.sql');
const migrationAppend = path.resolve(here, '../../migrations/0002_soul_research_append_only.sql');

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function signedToken(claims) {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  jwk.kid = 'LOADTEST-kid';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' }));
  const payload = b64url(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(header + '.' + payload));
  return { token: header + '.' + payload + '.' + b64url(sig), jwk };
}

test('token verification accepts a mocked JWKS signature and rejects a bad audience', async () => {
  const now = Math.floor(Date.now() / 1000);
  const good = await signedToken({
    aud: 'tbc-app-60125',
    iss: 'https://securetoken.google.com/tbc-app-60125',
    sub: 'LOADTEST-leader',
    iat: now - 10,
    exp: now + 600,
  });
  const verified = await verifyFirebaseIdToken(good.token, { fetchJwks: async () => ({ keys: [good.jwk] }) });
  assert.equal(verified.uid, 'LOADTEST-leader');
  const bad = await signedToken({
    aud: 'other-project',
    iss: 'https://securetoken.google.com/tbc-app-60125',
    sub: 'LOADTEST-leader',
    iat: now - 10,
    exp: now + 600,
  });
  assert.equal(await verifyFirebaseIdToken(bad.token, { fetchJwks: async () => ({ keys: [bad.jwk] }) }), null);
});

test('leader check allows admin and Soul Winning leaders only', () => {
  assert.equal(isResearchLeader({ role: 'admin', leaderOf: [] }), true);
  assert.equal(isResearchLeader({ role: 'leader', leaderOf: ['Soul Winning'] }), true);
  assert.equal(isResearchLeader({ role: 'member', leaderOf: [] }), false);
});

test('bot write returns 503 when the secret is unset', async () => {
  const res = await handleResearch(new Request('https://app.example/api/research/notes', {
    method: 'POST',
    headers: { Authorization: 'Bearer anything' },
    body: JSON.stringify({ houseId: 'LOADTEST-house' }),
  }), {});
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'research disabled' });
});

test('bot write rejects a wrong bearer token', async () => {
  const res = await handleResearch(new Request('https://app.example/api/research/notes', {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-token' },
    body: JSON.stringify({ houseId: 'LOADTEST-house', sources: [{ kind: 'public_listing', url: 'https://example.invalid' }] }),
  }), { SOUL_RESEARCH_BOT_TOKEN: 'LOADTEST-bot-token', SOUL_RESEARCH_DB: {} });
  assert.equal(res.status, 401);
});

test('schema rejects a minor flag and a disallowed source kind', { skip: sqliteSkip || false }, () => {
  if (!DatabaseSync) {
    console.log('SKIP schema test: node:sqlite is unavailable in this Node runtime');
    return;
  }
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(migration, 'utf8'));
  db.exec(fs.readFileSync(migrationAppend, 'utf8'));
  assert.throws(() => db.exec("INSERT INTO research_notes (id, house_id, status, contains_minor, created_at, created_by) VALUES ('LOADTEST-note', 'LOADTEST-house', 'draft', 1, '2026-12-23', 'LOADTEST');"));
  db.exec("INSERT INTO research_notes (id, house_id, status, contains_minor, created_at, created_by) VALUES ('LOADTEST-note', 'LOADTEST-house', 'draft', 0, '2026-12-23', 'LOADTEST');");
  assert.throws(() => db.exec("INSERT INTO research_sources (id, note_id, kind, url, retrieved_at) VALUES ('LOADTEST-src', 'LOADTEST-note', 'people_search', 'https://example.invalid', '2026-12-23');"));
});

test('SM-22 audit and access logs reject update and delete', { skip: sqliteSkip || false }, () => {
  if (!DatabaseSync) {
    console.log('SKIP schema test: node:sqlite is unavailable in this Node runtime');
    return;
  }
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(migration, 'utf8'));
  db.exec(fs.readFileSync(migrationAppend, 'utf8'));
  db.exec("INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES ('LOADTEST-audit', 'create', 'bot', 'LOADTEST-note', 'LOADTEST-house', '2026-12-23', 'LOADTEST');");
  db.exec("INSERT INTO research_note_access (id, note_id, uid, accessed_at) VALUES ('LOADTEST-access', 'LOADTEST-note', 'LOADTEST-leader', '2026-12-23');");
  assert.throws(() => db.exec("UPDATE research_audit SET detail = 'changed' WHERE id = 'LOADTEST-audit';"));
  assert.throws(() => db.exec("DELETE FROM research_audit WHERE id = 'LOADTEST-audit';"));
  assert.throws(() => db.exec("UPDATE research_note_access SET uid = 'other' WHERE id = 'LOADTEST-access';"));
  assert.throws(() => db.exec("DELETE FROM research_note_access WHERE id = 'LOADTEST-access';"));
});
