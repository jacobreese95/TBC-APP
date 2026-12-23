// Event push notifications: audience filter, authorization, token pruning, JWT building,
// rate limiting, and the /api/push/send event path of the real Worker with a mocked fetch.
// No live Firebase or FCM is touched. All keys are generated per run.
//   node --test tests/unit/event-push.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify as nodeVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '../../TBC-APP');
const core = await import(path.join(appDir, 'push-core.js'));
const worker = (await import(path.join(appDir, 'worker.js'))).default;

const saKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ client_email: 'test@example.invalid', private_key: saKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const idKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });

// ---------- pure helpers ----------
test('eventAudience: ministry events go to approved members of that ministry only', () => {
  const users = [
    { id: 'lead', approved: true, ministries: ['Nursery'] },
    { id: 'n1', approved: true, ministries: ['Nursery', 'Whole Church'] },
    { id: 'n2', approved: false, ministries: ['Nursery'] },
    { id: 'n3', ministries: ['Nursery'] },
    { id: 'm1', approved: true, ministries: ['Music Ministry'] },
    { id: 'a1', approved: true, role: 'admin', ministries: [] },
    { id: 'wc', approved: true },
  ];
  assert.deepEqual(core.eventAudience(users, { ministry: 'Nursery' }, 'lead').sort(), ['n1']);
  assert.deepEqual(core.eventAudience(users, { ministry: 'Whole Church' }, 'lead').sort(), ['a1', 'm1', 'n1', 'wc']);
  assert.deepEqual(core.eventAudience(users, {}, 'lead').sort(), ['a1', 'm1', 'n1', 'wc'], 'no ministry = Whole Church');
});

test('canAnnounceEvent: admins and leaders of that ministry only', () => {
  const ev = { ministry: 'Nursery', createdByUid: 'creator' };
  assert.equal(core.canAnnounceEvent({ approved: true, role: 'admin' }, ev), true);
  assert.equal(core.canAnnounceEvent({ approved: true, role: 'leader', leaderOf: ['Nursery'] }, ev), true);
  assert.equal(core.canAnnounceEvent({ approved: true, role: 'leader', leaderOf: ['Media'] }, ev), false);
  assert.equal(core.canAnnounceEvent({ approved: true, role: 'member' }, ev), false);
  assert.equal(core.canAnnounceEvent({ approved: true, uid: 'creator' }, ev), false, 'creator alone is not enough');
  assert.equal(core.canAnnounceEvent({ approved: false, role: 'admin' }, ev), false, 'suspended admin');
  assert.equal(core.canAnnounceEvent({ approved: true, leaderOf: ['Whole Church'] }, { }), true, 'no ministry = Whole Church');
});

test('dedupeTokens keeps one entry per token', () => {
  const out = core.dedupeTokens([{ token: 'a', path: 'p1' }, { token: 'b' }, { token: 'a', path: null }, null, { token: '' }]);
  assert.deepEqual(out.map(t => t.token), ['a', 'b']);
  assert.equal(out[0].path, 'p1');
});

test('isDeadTokenResult detects 404 / NOT_FOUND / UNREGISTERED only', () => {
  assert.equal(core.isDeadTokenResult({ ok: false, status: 404, error: {} }), true);
  assert.equal(core.isDeadTokenResult({ ok: false, status: 400, error: { status: 'NOT_FOUND' } }), true);
  assert.equal(core.isDeadTokenResult({ ok: false, status: 400, error: { details: [{ errorCode: 'UNREGISTERED' }] } }), true);
  assert.equal(core.isDeadTokenResult({ ok: false, status: 400, error: { status: 'INVALID_ARGUMENT' } }), false);
  assert.equal(core.isDeadTokenResult({ ok: false, status: 503, error: { status: 'UNAVAILABLE' } }), false);
  assert.equal(core.isDeadTokenResult({ ok: true, status: 200 }), false);
});

test('buildServiceAccountJwt signs an RS256 assertion verifiable with the fake public key', async () => {
  const sa = JSON.parse(SA);
  const jwt = await core.buildServiceAccountJwt(sa, 1800000000);
  const [h, c, s] = jwt.split('.');
  const dec = (x) => JSON.parse(Buffer.from(x, 'base64url').toString());
  assert.deepEqual(dec(h), { alg: 'RS256', typ: 'JWT' });
  const claims = dec(c);
  assert.equal(claims.iss, 'test@example.invalid');
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.iat, 1800000000);
  assert.equal(claims.exp, 1800003600);
  assert.match(claims.scope, /firebase\.messaging/);
  assert.ok(nodeVerify('RSA-SHA256', Buffer.from(h + '.' + c), saKeys.publicKey, Buffer.from(s, 'base64url')));
  assert.ok(!jwt.includes('='), 'base64url, no padding');
});

test('createRateLimiter allows N per window then blocks until the window passes', () => {
  const allow = core.createRateLimiter(2, 1000);
  assert.equal(allow('u', 0), true);
  assert.equal(allow('u', 10), true);
  assert.equal(allow('u', 20), false);
  assert.equal(allow('v', 20), true, 'per key');
  assert.equal(allow('u', 1011), true);
});

// ---------- client: permission prompt only from the Enable button ----------
test('push.js never asks for notification permission on load; only enable() asks, after a tap', () => {
  const src = readFileSync(path.join(appDir, 'push.js'), 'utf8');
  const calls = src.match(/Notification\.requestPermission/g) || [];
  assert.equal(calls.length, 1, 'exactly one requestPermission call');
  const enableStart = src.indexOf('async function enable()');
  const enableEnd = src.indexOf('var fgListening');
  const at = src.indexOf('Notification.requestPermission');
  assert.ok(enableStart > 0 && at > enableStart && at < enableEnd, 'requestPermission is inside enable()');
  assert.match(src, /on\.addEventListener\('click'/);
  const cfg = readFileSync(path.join(appDir, 'push-config.js'), 'utf8');
  assert.ok(!cfg.includes('REPLACE_WITH'), 'VAPID key configured');
});

// ---------- Worker event path ----------
function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  const fields = {};
  Object.keys(v).forEach(k => { fields[k] = enc(v[k]); });
  return { mapValue: { fields } };
}
function doc(p, data) {
  const fields = {};
  Object.keys(data).forEach(k => { fields[k] = enc(data[k]); });
  return { name: 'projects/p/databases/(default)/documents/' + p, fields };
}
function b64u(o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); }
const { createSign } = await import('node:crypto');
function idToken(uid) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'k1' });
  const p = b64u({ aud: 'tbc-app-60125', iss: 'https://securetoken.google.com/tbc-app-60125', sub: uid, iat: now - 10, exp: now + 3600 });
  const signer = createSign('RSA-SHA256'); signer.update(h + '.' + p);
  return h + '.' + p + '.' + signer.sign(idKeys.privateKey).toString('base64url');
}

const USERS = {
  'adm': { approved: true, role: 'admin', name: 'Admin' },
  'nlead': { approved: true, role: 'leader', leaderOf: ['Nursery'], ministries: ['Nursery'], name: 'Nursery Lead' },
  'mlead': { approved: true, role: 'leader', leaderOf: ['Music Ministry'], ministries: ['Music Ministry'] },
  'creator': { approved: true, role: 'member', ministries: ['Nursery'] },
  'n1': { approved: true, ministries: ['Nursery'] },
  'n2': { approved: true, ministries: ['Nursery'] },
  'pend': { approved: false, ministries: ['Nursery'] },
  'm1': { approved: true, ministries: ['Music Ministry'] },
};
const EVENTS = {
  'evN': { title: 'LOADTEST Nursery night', ministry: 'Nursery', date: '2026-12-30', time: '18:30', createdByUid: 'creator' },
  'evW': { title: 'LOADTEST Potluck', ministry: 'Whole Church', date: '2026-12-31' },
};
// tokens per user: n1 has two docs with the same token (dup) plus a dead one; n2 has a legacy map token
const TOKENS = {
  n1: [{ id: 'a', token: 'tok-n1' }, { id: 'b', token: 'tok-n1' }, { id: 'dead', token: 'tok-dead' }],
  n2: [],
  nlead: [{ id: 'l', token: 'tok-nlead' }],
  adm: [{ id: 'x', token: 'tok-adm' }],
  m1: [{ id: 'm', token: 'tok-m1' }],
  pend: [{ id: 'p', token: 'tok-pend' }],
};

function installFetch(log) {
  const real = globalThis.fetch;
  const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    const entry = { url, method, body: init.body };
    log.push(entry);
    if (url.includes('/service_accounts/v1/jwk/securetoken')) {
      const jwk = idKeys.publicKey.export({ format: 'jwk' });
      return J({ keys: [Object.assign({ kid: 'k1' }, jwk)] });
    }
    if (url.startsWith('https://oauth2.googleapis.com/token')) return J({ access_token: 'fake', expires_in: 3600 });
    let m = url.match(/\/documents\/events\/([^/?]+)$/);
    if (m) return EVENTS[m[1]] ? J(doc('events/' + m[1], EVENTS[m[1]])) : J({}, 404);
    m = url.match(/\/documents\/users\/([^/?]+)\/fcmTokens/);
    if (m && method === 'GET') return J({ documents: (TOKENS[m[1]] || []).map(t => doc('users/' + m[1] + '/fcmTokens/' + t.id, { token: t.token })) });
    if (url.includes('/fcmTokens/') && method === 'DELETE') return J({});
    m = url.match(/\/documents\/users\/([^/?]+)$/);
    if (m && method === 'GET') {
      if (!USERS[m[1]]) return J({}, 404);
      const d = Object.assign({}, USERS[m[1]]);
      if (m[1] === 'n2') d.fcmTokens = { legacy: { token: 'tok-n2' } };
      return J(doc('users/' + m[1], d));
    }
    if (url.endsWith(':runQuery')) {
      return J(Object.keys(USERS).filter(k => USERS[k].approved === true).map(k => ({ document: doc('users/' + k, USERS[k]) })));
    }
    if (url.includes('fcm.googleapis.com')) {
      const body = JSON.parse(init.body);
      if (body.message.token === 'tok-dead') return J({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, 404);
      return J({ name: 'ok' });
    }
    return J({ error: 'unexpected ' + url }, 500);
  };
  return () => { globalThis.fetch = real; };
}

async function sendEvent(uid, body, log) {
  const headers = { 'Content-Type': 'application/json' };
  if (uid) headers.Authorization = 'Bearer ' + idToken(uid);
  const res = await worker.fetch(new Request('https://app.example/api/push/send', { method: 'POST', headers, body: JSON.stringify(body) }), { FCM_SERVICE_ACCOUNT: SA }, {});
  return { status: res.status, json: await res.json() };
}
const sentTokens = (log) => log.filter(l => l.url.includes('fcm.googleapis.com')).map(l => JSON.parse(l.body).message.token).sort();

test('event push: no ID token -> 401', async () => {
  const log = []; const restore = installFetch(log);
  try {
    const r = await sendEvent(null, { kind: 'event', eventId: 'evN' }, log);
    assert.equal(r.status, 401);
    assert.equal(sentTokens(log).length, 0);
  } finally { restore(); }
});

test('event push: members, creators and leaders of other ministries are refused (403)', async () => {
  const log = []; const restore = installFetch(log);
  try {
    for (const uid of ['creator', 'mlead', 'n1', 'pend']) {
      const r = await sendEvent(uid, { kind: 'event', eventId: 'evN' }, log);
      assert.equal(r.status, 403, uid);
    }
    assert.equal(sentTokens(log).length, 0);
  } finally { restore(); }
});

test('event push: ministry leader notifies approved ministry members, dedupes and prunes dead tokens', async () => {
  const log = []; const restore = installFetch(log);
  try {
    const r = await sendEvent('nlead', { kind: 'event', eventId: 'evN' }, log);
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.deepEqual(sentTokens(log), ['tok-dead', 'tok-n1', 'tok-n2']);
    const msg = JSON.parse(log.find(l => l.url.includes('fcm.googleapis.com')).body).message;
    assert.match(msg.notification.title, /^New event: LOADTEST Nursery night/);
    assert.match(msg.notification.body, /Nursery · 2026-12-30 18:30/);
    const dels = log.filter(l => l.method === 'DELETE').map(l => l.url);
    assert.equal(dels.length, 1);
    assert.ok(dels[0].endsWith('/users/n1/fcmTokens/dead'));
    assert.equal(r.json.pruned, 1);
    // duplicate suppression: same event again within a minute -> 429
    const again = await sendEvent('nlead', { kind: 'event', eventId: 'evN' }, log);
    assert.equal(again.status, 429);
  } finally { restore(); }
});

test('event push: Whole Church event from an admin reaches every approved member except the sender', async () => {
  const log = []; const restore = installFetch(log);
  try {
    const r = await sendEvent('adm', { kind: 'event', eventId: 'evW', action: 'updated' }, log);
    assert.equal(r.status, 200);
    assert.deepEqual(sentTokens(log), ['tok-dead', 'tok-m1', 'tok-n1', 'tok-n2', 'tok-nlead']);
    const msg = JSON.parse(log.find(l => l.url.includes('fcm.googleapis.com')).body).message;
    assert.match(msg.notification.title, /^Event updated: /);
    assert.ok(!sentTokens(log).includes('tok-pend'));
  } finally { restore(); }
});
