// Security push-hardening follow-ups F-1, F-2, F-3 and P-3 (review of PR #43).
// Runs the real Worker with a mocked fetch and per-run fake keys. No live Firebase or FCM.
//   node --test tests/unit/push-followups.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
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

// ---------- Worker ----------
function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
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
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(uid) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u({ alg: 'RS256', kid: 'k1' });
  const p = b64u({ aud: 'tbc-app-60125', iss: 'https://securetoken.google.com/tbc-app-60125', sub: uid, iat: now - 10, exp: now + 3600 });
  const s = createSign('RSA-SHA256'); s.update(h + '.' + p);
  return h + '.' + p + '.' + s.sign(idKeys.privateKey).toString('base64url');
}

const ago = (ms) => new Date(Date.now() - ms);
let USERS, CHAT, DMS, failUsers, legacyOnly, fcmDead, upstreamFail;
function reset() {
  USERS = {
    adm: { approved: true, role: 'admin', name: 'Admin' },
    n1: { approved: true, ministries: ['Nursery'], name: 'Nancy' },
    n2: { approved: true, ministries: ['Nursery'], name: 'Ned' },
    m1: { approved: true, ministries: ['Music Ministry'], name: 'Mary' },
    lead: { approved: true, role: 'leader', leaderOf: ['Media'], name: 'Lee' },
    susp: { approved: false, ministries: ['Whole Church'], name: 'Suspended' },
    rl: { approved: true, ministries: ['Whole Church'], name: 'RL' },
  };
  CHAT = {};   // room -> [{id, uid, createdAt}]
  DMS = {};    // 'conversations/{cid}/messages/{id}' or 'messages/{id}' -> data
  failUsers = false; legacyOnly = false; fcmDead = false; upstreamFail = false;
}

function installFetch(log) {
  const real = globalThis.fetch;
  const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    log.push({ url, method, body: init.body });
    if (url.includes('/service_accounts/v1/jwk/securetoken')) {
      return J({ keys: [Object.assign({ kid: 'k1' }, idKeys.publicKey.export({ format: 'jwk' }))] });
    }
    if (url.startsWith('https://oauth2.googleapis.com/token')) return J({ access_token: 'fake', expires_in: 3600 });
    if (upstreamFail && (url.includes('1828') || url.includes('youtube') || url.includes('/documents'))) throw new TypeError('SECRET-UPSTREAM-DETAIL fetch failed');
    let m = url.match(/\/documents\/chats\/([^/:]+)\/messages\/([^/?]+)$/);
    if (m) {
      const room = decodeURIComponent(m[1]);
      const msg = (CHAT[room] || []).find(x => x.id === m[2]);
      return msg ? J(doc('chats/' + room + '/messages/' + msg.id, msg)) : J({}, 404);
    }
    m = url.match(/\/documents\/chats\/([^/:]+):runQuery$/);
    if (m) {
      const room = decodeURIComponent(m[1]);
      const q = JSON.parse(init.body).structuredQuery;
      const want = q.where.fieldFilter.value.stringValue;
      return J((CHAT[room] || []).filter(x => x.uid === want).map(x => ({ document: doc('chats/' + room + '/messages/' + x.id, x) })));
    }
    m = url.match(/\/documents\/((?:conversations\/[^/]+\/)?messages\/[^/?]+)$/);
    if (m) { const p = decodeURIComponent(m[1]); return DMS[p] ? J(doc(p, DMS[p])) : J({}, 404); }
    m = url.match(/\/documents\/users\/([^/?]+)\/fcmTokens/);
    if (m && method === 'GET') { const uid = decodeURIComponent(m[1]); return J(legacyOnly ? {} : { documents: [doc('users/' + uid + '/fcmTokens/t', { token: 'tok-' + uid })] }); }
    m = url.match(/\/documents\/users\/([^/?]+)$/);
    if (m && method === 'GET') {
      if (failUsers) return J({ error: { message: 'SECRET-UPSTREAM-DETAIL users/x failed' } }, 403);
      const uid = decodeURIComponent(m[1]);
      return USERS[uid] ? J(doc('users/' + uid, USERS[uid])) : J({}, 404);
    }
    if (url.endsWith(':runQuery')) return J(Object.keys(USERS).filter(k => USERS[k].approved === true).map(k => ({ document: doc('users/' + k, USERS[k]) })));
    if (url.includes('fcm.googleapis.com')) return fcmDead ? J({ error: { status: 'NOT_FOUND' } }, 404) : J({ name: 'ok' });
    return J({ error: 'unexpected ' + url }, 500);
  };
  return () => { globalThis.fetch = real; };
}
const sentTo = (log) => log.filter(l => l.url.includes('fcm.googleapis.com')).map(l => JSON.parse(l.body).message.token).sort();

async function call(p, uid, body, env = {}, headers = {}) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, headers);
  if (uid) h.Authorization = 'Bearer ' + idToken(uid);
  const res = await worker.fetch(new Request('https://app.example' + p, { method: body === undefined && p.indexOf('/api/push/') !== 0 ? 'GET' : 'POST', headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), Object.assign({ FCM_SERVICE_ACCOUNT: SA }, env), {});
  const text = await res.text();
  let j = null; try { j = JSON.parse(text); } catch (e) {}
  return { status: res.status, json: j, text };
}
async function withMock(fn) {
  reset();
  const log = []; const restore = installFetch(log);
  const errs = []; const origErr = console.error;
  console.error = (...a) => errs.push(a.map(String).join(' '));
  try { return await fn(log, errs); } finally { restore(); console.error = origErr; }
}


function setupDm(from, to, mid, createdAt = ago(1000), legacy = false) {
  const cid = [from, to].sort().join('__');
  if (legacy) DMS['messages/' + mid] = { kind: 'dm', cid, senderId: from, text: 'hi', createdAt };
  else DMS['conversations/' + cid + '/messages/' + mid] = { senderId: from, text: 'hi', createdAt };
  return cid;
}
const fcmBodies = (log) => log.filter(l => l.url.includes('fcm.googleapis.com')).map(l => JSON.parse(l.body).message);

test('F-1 chat: a member with more than 50 messages in the room still gets the push (direct get by id)', () => withMock(async (log) => {
  // 60 older messages from n1 with ids that sort before the new one, plus the new message.
  CHAT.Nursery = [];
  for (let i = 0; i < 60; i++) CHAT.Nursery.push({ id: 'a' + String(i).padStart(3, '0'), uid: 'n1', createdAt: ago(60 * 60000 + i) });
  CHAT.Nursery.push({ id: 'zz-new', uid: 'n1', createdAt: ago(1000) });
  const r = await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'zz-new' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(sentTo(log), ['tok-adm', 'tok-n2']);
  assert.ok(log.some(l => l.method === 'GET' && l.url.endsWith('/documents/chats/Nursery/messages/zz-new')));
  assert.ok(!log.some(l => l.url.includes('/documents/chats/Nursery:runQuery')), 'limit-50 scan removed');
}));

test('F-1 chat: messageId of another member\'s message, or of a stale message, is refused (404)', () => withMock(async (log) => {
  CHAT.Nursery = [{ id: 'theirs', uid: 'n2', createdAt: ago(1000) }, { id: 'mine-old', uid: 'n1', createdAt: ago(6 * 60000) }, { id: 'mine-new', uid: 'n1', createdAt: ago(1000) }];
  assert.equal((await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'theirs' })).status, 404);
  assert.equal((await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'mine-old' })).status, 404);
  assert.equal((await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'missing' })).status, 404);
  assert.equal(sentTo(log).length, 0);
  assert.equal((await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'mine-new' })).status, 200);
}));

test('F-1 chat client sends messageId: docRef.id after saving the message', () => {
  const src = readFileSync(path.join(appDir, 'chat-room-app.js'), 'utf8');
  assert.match(src, /\.then\(function \(docRef\)/);
  assert.match(src, /notifyPush\(\{ kind: 'chat', room: room, prayer: !!isPrayer, messageId: docRef && docRef\.id \}\)/);
});

test('F-2 chat and DM: missing or empty messageId returns 400 before any message read', () => withMock(async (log) => {
  const cid = setupDm('n1', 'n2', 'dm-x');
  CHAT.Nursery = [{ id: 'c1', uid: 'n1', createdAt: ago(1000) }];
  for (const body of [
    { kind: 'chat', room: 'Nursery' },
    { kind: 'chat', room: 'Nursery', messageId: '' },
    { kind: 'chat', room: 'Nursery', messageId: 42 },
    { kind: 'dm', cid, toUid: 'n2' },
    { kind: 'dm', cid, toUid: 'n2', messageId: '  ' },
  ]) {
    const r = await call('/api/push/send', 'n1', body);
    assert.equal(r.status, 400, JSON.stringify(body) + ' -> ' + r.text);
  }
  assert.equal(sentTo(log).length, 0);
  assert.ok(!log.some(l => /\/documents\/(chats|conversations|messages)\//.test(l.url)), 'no message reads');
}));

test('F-2 DM: a stale DM older than 5 minutes is rejected (404)', () => withMock(async (log) => {
  let cid = setupDm('n1', 'n2', 'dm-stale', ago(6 * 60000));
  let r = await call('/api/push/send', 'n1', { kind: 'dm', cid, toUid: 'n2', messageId: 'dm-stale' });
  assert.equal(r.status, 404);
  assert.equal(r.json.error, 'Message is not recent');
  cid = setupDm('n1', 'n2', 'dm-nostamp', null);
  r = await call('/api/push/send', 'n1', { kind: 'dm', cid, toUid: 'n2', messageId: 'dm-nostamp' });
  assert.equal(r.status, 404, 'no createdAt is not treated as recent');
  assert.equal(sentTo(log).length, 0);
  cid = setupDm('n1', 'n2', 'dm-fresh', ago(4 * 60000));
  r = await call('/api/push/send', 'n1', { kind: 'dm', cid, toUid: 'n2', messageId: 'dm-fresh' });
  assert.equal(r.status, 200);
  assert.deepEqual(sentTo(log), ['tok-n2']);
}));

test('F-2 DM: legacy compat-mode DM gets the same 5-minute max age', () => withMock(async (log) => {
  let cid = setupDm('n2', 'm1', 'lg-old', ago(30 * 60000), true);
  assert.equal((await call('/api/push/send', 'n2', { kind: 'dm', cid, toUid: 'm1', messageId: 'lg-old' })).status, 404);
  cid = setupDm('n2', 'm1', 'lg-new', ago(1000), true);
  assert.equal((await call('/api/push/send', 'n2', { kind: 'dm', cid, toUid: 'm1', messageId: 'lg-new' })).status, 200);
  assert.deepEqual(sentTo(log), ['tok-m1']);
}));

test('F-3 chat: prayer wording comes from the stored isPrayer, not body.prayer', () => withMock(async (log) => {
  CHAT.Nursery = [{ id: 'p1', uid: 'n1', createdAt: ago(1000), isPrayer: false }, { id: 'p2', uid: 'n2', createdAt: ago(1000), isPrayer: true }];
  await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'p1', prayer: true });
  let bodies = fcmBodies(log);
  assert.ok(bodies.length > 0);
  bodies.forEach(m => { assert.equal(m.notification.title, 'Nursery'); assert.match(m.notification.body, /posted in Nursery$/); });
  log.length = 0;
  await call('/api/push/send', 'n2', { kind: 'chat', room: 'Nursery', messageId: 'p2', prayer: false });
  bodies = fcmBodies(log);
  assert.ok(bodies.length > 0);
  bodies.forEach(m => { assert.equal(m.notification.title, 'Nursery · Prayer request'); assert.match(m.notification.body, /posted a prayer request$/); });
}));

test('F-3 pruneToken encodes a legacy token owner uid in the Firestore path', () => withMock(async (log) => {
  const weird = 'a/b?c';
  USERS[weird] = { approved: true, fcmTokens: { k1: { token: 'legacy-weird' } } };
  legacyOnly = true; fcmDead = true;
  const cid = setupDm('n1', weird, 'dm-prune');
  const r = await call('/api/push/send', 'n1', { kind: 'dm', cid, toUid: weird, messageId: 'dm-prune' }, { PUSH_COMPAT_MODE: 'true' });
  assert.equal(r.status, 200, r.text);
  const patches = log.filter(l => l.method === 'PATCH').map(l => l.url);
  assert.ok(patches.some(u => u.includes('/users/a%2Fb%3Fc?')), JSON.stringify(patches));
  assert.ok(!patches.some(u => u.includes('/users/a/b')), 'raw slash not used');
}));

test('F-3 Webster, YouTube and public-events 502s return a generic body and log the detail', () => withMock(async (log, errs) => {
  upstreamFail = true;
  const checks = [
    ['/api/webster1828/grace', 'Webster proxy failed'],
    ['/api/youtube/search?part=snippet', 'YouTube is unavailable right now'],
    ['/api/public-events', 'public events failed'],
  ];
  for (const [p, msg] of checks) {
    errs.length = 0;
    const r = await call(p, null, undefined, { YOUTUBE_API_KEY: 'k' });
    assert.equal(r.status, 502, p + ' -> ' + r.status + ' ' + r.text);
    assert.ok(r.text.includes(msg), r.text);
    assert.ok(!r.text.includes('SECRET-UPSTREAM-DETAIL'), p);
    assert.ok(errs.some(e => e.includes('SECRET-UPSTREAM-DETAIL')), p + ' logs detail: ' + JSON.stringify(errs));
  }
}));

test('P-3 rate limiter evicts only expired entries past 5000 keys, keeping active counters', () => {
  const allow = core.createRateLimiter(1, 1000);
  for (let i = 0; i < 5000; i++) assert.equal(allow('old-' + i, 0), true);
  assert.equal(allow('active', 1500), true);
  // At t=2000 the old keys have expired; adding one more pushes the map past 5000 and evicts them.
  assert.equal(allow('fresh', 2000), true);
  assert.equal(allow('active', 2000), false, 'active counter survived the cleanup');
});
