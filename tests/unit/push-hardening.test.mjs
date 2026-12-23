// Security push review fixes P-1, P-2, P-3 (comments), P-4, P-7, P-8.
// Runs the real Worker with a mocked fetch and per-run fake keys. No live Firebase or FCM.
//   node --test tests/unit/push-hardening.test.mjs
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

// ---------- pure helpers ----------
test('P-1 canUseRoom matches firestore.rules canUseRoom', () => {
  assert.equal(core.canUseRoom({ approved: true, role: 'admin' }, 'Nursery'), true);
  assert.equal(core.canUseRoom({ approved: true, ministries: [] }, 'Whole Church'), true);
  assert.equal(core.canUseRoom({ approved: true, ministries: ['Nursery'] }, 'Nursery'), true);
  assert.equal(core.canUseRoom({ approved: true, ministries: [], leaderOf: ['Media'] }, 'Media'), true);
  assert.equal(core.canUseRoom({ approved: true, ministries: ['Music Ministry'] }, 'Nursery'), false);
  assert.equal(core.canUseRoom({ approved: false, role: 'admin' }, 'Whole Church'), false);
  assert.equal(core.canUseRoom(null, 'Whole Church'), false);
  const rules = readFileSync(path.resolve(appDir, '../firestore.rules'), 'utf8');
  assert.match(rules, /function canUseRoom\(room\)/);
});

test('P-7 constantTimeEqual', async () => {
  assert.equal(await core.constantTimeEqual('abc', 'abc'), true);
  assert.equal(await core.constantTimeEqual('abc', 'abd'), false);
  assert.equal(await core.constantTimeEqual('abc', 'abcd'), false);
  assert.equal(await core.constantTimeEqual('', ''), true);
  const src = readFileSync(path.join(appDir, 'worker.js'), 'utf8');
  assert.ok(!/given !== env\.REMINDER_TRIGGER_SECRET/.test(src), 'no plain !== comparison left');
});

test('P-3 limits are documented as best effort (comments only)', () => {
  const src = readFileSync(path.join(appDir, 'worker.js'), 'utf8');
  assert.match(src, /P-3[\s\S]{0,400}best effort/);
});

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
let USERS, CHAT, DMS, failUsers;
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
  failUsers = false;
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
    if (m) { const uid = decodeURIComponent(m[1]); return J({ documents: [doc('users/' + uid + '/fcmTokens/t', { token: 'tok-' + uid })] }); }
    m = url.match(/\/documents\/users\/([^/?]+)$/);
    if (m && method === 'GET') {
      if (failUsers) return J({ error: { message: 'SECRET-UPSTREAM-DETAIL users/x failed' } }, 403);
      const uid = decodeURIComponent(m[1]);
      return USERS[uid] ? J(doc('users/' + uid, USERS[uid])) : J({}, 404);
    }
    if (url.endsWith(':runQuery')) return J(Object.keys(USERS).filter(k => USERS[k].approved === true).map(k => ({ document: doc('users/' + k, USERS[k]) })));
    if (url.includes('fcm.googleapis.com')) return J({ name: 'ok' });
    return J({ error: 'unexpected ' + url }, 500);
  };
  return () => { globalThis.fetch = real; };
}
const sentTo = (log) => log.filter(l => l.url.includes('fcm.googleapis.com')).map(l => JSON.parse(l.body).message.token).sort();

async function call(p, uid, body, env = {}, headers = {}) {
  const h = Object.assign({ 'Content-Type': 'application/json' }, headers);
  if (uid) h.Authorization = 'Bearer ' + idToken(uid);
  const res = await worker.fetch(new Request('https://app.example' + p, { method: 'POST', headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), Object.assign({ FCM_SERVICE_ACCOUNT: SA }, env), {});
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

test('P-1 chat: sender outside the room is refused (403), even with a message there', () => withMock(async (log) => {
  CHAT.Nursery = [{ id: 'c1', uid: 'm1', createdAt: ago(1000) }];
  const r = await call('/api/push/send', 'm1', { kind: 'chat', room: 'Nursery', messageId: 'c1' });
  assert.equal(r.status, 403);
  assert.equal(sentTo(log).length, 0);
}));

test('P-1 chat: room member with no message, or only an old message, is refused (404)', () => withMock(async (log) => {
  let r = await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'none' });
  assert.equal(r.status, 404);
  CHAT.Nursery = [{ id: 'old', uid: 'n1', createdAt: ago(30 * 60000) }, { id: 'other', uid: 'n2', createdAt: ago(1000) }];
  r = await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'old' });
  assert.equal(r.status, 404);
  assert.equal(sentTo(log).length, 0);
}));

test('P-1 chat: room member with a recent message sends to the room (admins included)', () => withMock(async (log) => {
  CHAT.Nursery = [{ id: 'c2', uid: 'n1', createdAt: ago(2000) }];
  const r = await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'c2' });
  assert.equal(r.status, 200);
  assert.deepEqual(sentTo(log), ['tok-adm', 'tok-n2']);
  assert.ok(log.some(l => l.url.includes('/documents/chats/Nursery/messages/c2')), 'read the message directly by id');
  assert.ok(!log.some(l => l.url.includes('/documents/chats/Nursery:runQuery')), 'no limit-50 scan');
}));

test('P-1 chat: leader of the room (leaderOf) and admins are allowed', () => withMock(async (log) => {
  CHAT.Media = [{ id: 'md1', uid: 'lead', createdAt: ago(1000) }];
  CHAT.Sentry = [{ id: 's1', uid: 'adm', createdAt: ago(1000) }];
  assert.equal((await call('/api/push/send', 'lead', { kind: 'chat', room: 'Media', messageId: 'md1' })).status, 200);
  assert.equal((await call('/api/push/send', 'adm', { kind: 'chat', room: 'Sentry', messageId: 's1' })).status, 200);
}));

test('P-2 chat: replaying the same message does not send again', () => withMock(async (log) => {
  CHAT.Nursery = [{ id: 'c3', uid: 'n2', createdAt: ago(1000) }];
  const a = await call('/api/push/send', 'n2', { kind: 'chat', room: 'Nursery', messageId: 'c3' });
  assert.equal(a.status, 200);
  const n = sentTo(log).length;
  assert.ok(n > 0);
  const b = await call('/api/push/send', 'n2', { kind: 'chat', room: 'Nursery', messageId: 'c3' });
  assert.equal(b.status, 200);
  assert.equal(b.json.duplicate, true);
  assert.equal(sentTo(log).length, n);
}));

function setupDm(from, to, mid) {
  const cid = [from, to].sort().join('__');
  DMS['conversations/' + cid + '/messages/' + mid] = { senderId: from, text: 'hi', createdAt: ago(1000) };
  return cid;
}

test('P-2 DM: replaying the same messageId does not send again', () => withMock(async (log) => {
  const cid = setupDm('n1', 'n2', 'dm-replay');
  const body = { kind: 'dm', cid, toUid: 'n2', messageId: 'dm-replay' };
  const a = await call('/api/push/send', 'n1', body);
  assert.equal(a.status, 200);
  assert.deepEqual(sentTo(log), ['tok-n2']);
  const b = await call('/api/push/send', 'n1', body);
  assert.equal(b.json.duplicate, true);
  assert.deepEqual(sentTo(log), ['tok-n2']);
}));

test('P-2 DM: per-sender limit returns 429 after 20 sends in 10 minutes', () => withMock(async (log) => {
  let limited = 0;
  for (let i = 0; i < 22; i++) {
    const cid = setupDm('rl', 'n2', 'rl-' + i);
    const r = await call('/api/push/send', 'rl', { kind: 'dm', cid, toUid: 'n2', messageId: 'rl-' + i });
    if (r.status === 429) limited++;
    else assert.equal(r.status, 200, 'send ' + i);
  }
  assert.equal(limited, 2);
}));

test('P-2 chat: per-sender limit returns 429', () => withMock(async () => {
  let limited = 0;
  for (let i = 0; i < 22; i++) {
    CHAT['Whole Church'] = [{ id: 'wc-' + i, uid: 'm1', createdAt: ago(500) }];
    const r = await call('/api/push/send', 'm1', { kind: 'chat', room: 'Whole Church', messageId: 'wc-' + i });
    if (r.status === 429) limited++;
  }
  assert.ok(limited >= 1, 'some sends were limited');
}));

test('P-4 DM: suspended recipient gets no push; approved recipient does', () => withMock(async (log) => {
  let cid = setupDm('n1', 'susp', 'dm-susp');
  const a = await call('/api/push/send', 'n1', { kind: 'dm', cid, toUid: 'susp', messageId: 'dm-susp' });
  assert.equal(a.status, 200);
  assert.equal(sentTo(log).length, 0);
  cid = setupDm('n2', 'n1', 'dm-ok');
  await call('/api/push/send', 'n2', { kind: 'dm', cid, toUid: 'n1', messageId: 'dm-ok' });
  assert.deepEqual(sentTo(log), ['tok-n1']);
}));

test('P-4 tokensForUser encodes the uid in Firestore paths', () => withMock(async (log) => {
  const weird = 'a/b?c';
  USERS[weird] = { approved: true };
  const cid = setupDm('n1', weird, 'dm-enc');
  await call('/api/push/send', 'n1', { kind: 'dm', cid, toUid: weird, messageId: 'dm-enc' });
  const tokenReads = log.filter(l => l.url.includes('/fcmTokens') && l.method === 'GET').map(l => l.url);
  assert.ok(tokenReads.some(u => u.includes('/users/a%2Fb%3Fc/fcmTokens')), JSON.stringify(tokenReads));
  assert.ok(!tokenReads.some(u => u.includes('/users/a/b')), 'raw slash not used');
}));

test('P-7 run-reminders: wrong or missing secret is 403; right secret runs', () => withMock(async () => {
  const env = { REMINDER_TRIGGER_SECRET: 'correct-horse-battery' };
  assert.equal((await call('/api/push/run-reminders', null, undefined, env, { 'X-Reminder-Secret': 'wrong' })).status, 403);
  assert.equal((await call('/api/push/run-reminders', null, undefined, env)).status, 403);
  assert.equal((await call('/api/push/run-reminders', null, undefined, {}, { 'X-Reminder-Secret': '' })).status, 403);
  const ok = await call('/api/push/run-reminders', null, undefined, env, { 'X-Reminder-Secret': 'correct-horse-battery' });
  assert.notEqual(ok.status, 403);
}));

test('P-8 upstream failure returns a generic 502 and logs only the message', () => withMock(async (log, errs) => {
  failUsers = true;
  const r = await call('/api/push/send', 'n1', { kind: 'chat', room: 'Nursery', messageId: 'c9' });
  assert.equal(r.status, 502);
  assert.equal(r.json.error, 'push failed');
  assert.ok(!r.text.includes('SECRET-UPSTREAM-DETAIL'));
  assert.ok(!r.text.includes('Firestore'));
  assert.ok(errs.length >= 1);
  errs.forEach(e => assert.ok(!/\n\s+at /.test(e), 'no stack trace logged'));
}));
