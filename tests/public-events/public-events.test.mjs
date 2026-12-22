// Tests for the public calendar: only events explicitly flagged public === true are public.
// Runs the real Worker (TBC-APP/worker.js) with a mocked fetch, so no live Firebase is touched.
// The service-account key used here is generated per run and never leaves this process.
//   node --test tests/public-events/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '../../TBC-APP');
const worker = (await import(path.join(appDir, 'worker.js'))).default;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ client_email: 'test@example.invalid', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });

// ---- Firestore REST encoding of plain JS values ----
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
function doc(coll, id, data) {
  const fields = {};
  Object.keys(data).forEach(k => { fields[k] = enc(data[k]); });
  return { name: 'projects/p/databases/(default)/documents/' + coll + '/' + id, fields };
}

const PRIVATE = { assignedPeople: ['Jane Doe'], assignedToName: 'Jane Doe', assignedUids: ['uid-jane'], notes: 'private note', createdByUid: 'uid-admin', songLeadUid: 'uid-lead' };

function keyOf(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const today = new Date(); today.setHours(0, 0, 0, 0);
const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
const T = keyOf(today), TM = keyOf(tomorrow);

const EVENTS = [
  { id: 'pubWC', title: 'Sunday Worship', ministry: 'Whole Church', public: true, date: TM, ...PRIVATE },
  { id: 'legacyWC', title: 'Legacy Whole Church', ministry: 'Whole Church', date: TM, ...PRIVATE },
  { id: 'noMinLegacy', title: 'No ministry, no flag', date: TM },
  { id: 'stringTrue', title: 'String true', ministry: 'Whole Church', public: 'true', date: TM },
  { id: 'numTrue', title: 'Numeric 1', ministry: 'Whole Church', public: 1, date: TM },
  { id: 'privFalse', title: 'Nursery meeting', ministry: 'Nursery', public: false, date: TM },
  { id: 'pubMusic', title: 'Concert', ministry: 'Music Ministry', public: true, date: TM },
  { id: 'legacySeries', title: 'Legacy weekly WC', ministry: 'Whole Church', date: T, recurrence: { freq: 'weekly', interval: 1 } },
  { id: 'privSeriesOccPublic', title: 'Private series', ministry: 'Whole Church', public: false, date: T,
    recurrence: { freq: 'weekly', interval: 1 }, exceptions: { [T]: { public: true, title: 'Made public?' } } },
  { id: 'pubSeriesOccPrivate', title: 'Public series', ministry: 'Sentry', public: true, date: T,
    recurrence: { freq: 'weekly', interval: 1, secret: 'x' }, exceptions: { [TM]: { public: false, time: '19:00', notes: 'hidden', assignedUids: ['u'] } } },
];

let USERS = null; // optional override of the users list
function installFetch(log) {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    log.push({ url, method });
    const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('https://oauth2.googleapis.com/token')) return J({ access_token: 'fake', expires_in: 3600 });
    if (url.includes('/documents/events?')) return J({ documents: EVENTS.map(e => { const { id, ...d } = e; return doc('events', id, d); }) });
    // T1: braces so the default users list is returned only for the users list request;
    // without them the next line returned for every later URL and the mocks below never ran.
    if (url.includes('/documents/users?')) {
      if (USERS) return J({ documents: USERS.map(u => { const { id, ...d } = u; return doc('users', id, d); }) });
      return J({ documents: [doc('users', 'u1', { approved: true, reminderPrefs: { enabled: true, allPublic: true, offsets: [1440] } })] });
    }
    // One device token per user (tokens are stored under users/{uid}/fcmTokens).
    const fcm = url.match(/\/documents\/users\/([^/?]+)\/fcmTokens/);
    if (fcm) return J({ documents: [doc('users/' + fcm[1] + '/fcmTokens', 't1', { token: 'tok-' + fcm[1] })] });
    if (url.includes('pushReminderLog') && method === 'POST') return J({});
    if (url.includes('fcm.googleapis.com')) return J({ name: 'ok' });
    return J({ error: 'unexpected ' + url }, 500);
  };
  return () => { globalThis.fetch = real; };
}

test('/api/public-events returns only events with public === true (strict boolean)', async () => {
  const log = []; const restore = installFetch(log);
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events'), { FCM_SERVICE_ACCOUNT: SA }, {});
    assert.equal(res.status, 200);
    const j = await res.json();
    const ids = j.events.map(e => e.id).sort();
    assert.deepEqual(ids, ['pubMusic', 'pubSeriesOccPrivate', 'pubWC']);
    j.events.forEach(e => assert.equal(e.public, true));
  } finally { restore(); }
});

test('/api/public-events never includes private fields', async () => {
  const log = []; const restore = installFetch(log);
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events'), { FCM_SERVICE_ACCOUNT: SA }, {});
    const text = await res.text();
    for (const s of ['Jane Doe', 'uid-jane', 'private note', 'uid-admin', 'uid-lead', 'hidden', 'assignedPeople', 'assignedUids', 'notes', 'createdByUid', 'songLeadUid', '"secret"']) {
      assert.ok(!text.includes(s), 'leaked: ' + s);
    }
    const j = JSON.parse(text);
    const allowed = new Set(['id', 'title', 'date', 'time', 'ministry', 'description', 'location', 'start', 'end', 'endTime', 'recurEnd', 'recurrence', 'exceptions', 'public']);
    j.events.forEach(e => Object.keys(e).forEach(k => assert.ok(allowed.has(k), 'unexpected field ' + k)));
    const series = j.events.find(e => e.id === 'pubSeriesOccPrivate');
    assert.deepEqual(series.exceptions[TM], { cancelled: false, time: '19:00' });
  } finally { restore(); }
});

test('/api/public-events without server credentials falls back to unauthenticated Firestore runQuery for public === true', async () => {
  const log = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    const headers = init.headers || {};
    const body = init.body ? JSON.parse(init.body) : null;
    log.push({ url, method, headers, body });
    if (url.endsWith('/documents:runQuery') && method === 'POST') {
      const rows = EVENTS.filter(e => e.public === true).map(e => { const { id, ...d } = e; return { document: doc('events', id, d) }; });
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'unexpected ' + url }), { status: 500 });
  };
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events'), {}, {});
    assert.equal(res.status, 200);
    const text = await res.text();
    for (const s of ['Jane Doe', 'uid-jane', 'private note', 'uid-admin', 'uid-lead', 'hidden', 'assignedPeople', 'assignedUids', 'notes', 'createdByUid', 'songLeadUid', '"secret"']) {
      assert.ok(!text.includes(s), 'leaked: ' + s);
    }
    const j = JSON.parse(text);
    assert.equal(j.ok, true);
    assert.equal(j.configured, true);
    assert.deepEqual(j.events.map(e => e.id).sort(), ['pubMusic', 'pubSeriesOccPrivate', 'pubWC']);
    j.events.forEach(e => assert.equal(e.public, true));
    assert.equal(log.length, 1);
    assert.equal(log[0].headers.Authorization, undefined);
    assert.deepEqual(log[0].body.structuredQuery.where.fieldFilter, {
      field: { fieldPath: 'public' },
      op: 'EQUAL',
      value: { booleanValue: true }
    });
  } finally { globalThis.fetch = real; }
});

test('/api/public-events without server credentials returns configured:false when Firestore rules deny public reads (403)', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED' } }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events'), {}, {});
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.ok, true);
    assert.equal(j.configured, false);
    assert.deepEqual(j.events, []);
  } finally { globalThis.fetch = real; }
});

test('events.html shows only events with public === true, even from a stale/unfiltered response', async () => {
  const html = readFileSync(path.join(appDir, 'events.html'), 'utf8');
  const m = html.match(/function isPublic\(ev\) \{[^}]*\}/);
  assert.ok(m, 'isPublic found in events.html');
  const isPublic = new Function(m[0] + '; return isPublic;')();
  assert.equal(isPublic({ public: true }), true);
  assert.equal(isPublic({ ministry: 'Whole Church' }), false);
  assert.equal(isPublic({ ministry: 'Whole Church', public: false }), false);
  assert.equal(isPublic({ public: 'true' }), false);
  assert.equal(isPublic({ public: 1 }), false);
  assert.equal(isPublic(null), false);
  // No remaining Whole Church inference in the public page.
  assert.ok(!/ministry[^\n]*=== 'Whole Church'[^\n]*public|public[^\n]*Whole Church'\)/.test(html));
  assert.ok(!html.includes('firestore.googleapis.com'), 'public page must not read Firestore directly');
});

test('calendar edit form treats events without the flag as not public', async () => {
  const src = readFileSync(path.join(appDir, 'calendar-recurrence-ui.js'), 'utf8');
  const m = src.match(/function isPublic\(ev\) \{[\s\S]*?\n  \}/);
  assert.ok(m);
  const isPublic = new Function(m[0] + '; return isPublic;')();
  assert.equal(isPublic({ public: true, ministry: 'Nursery' }), true);
  assert.equal(isPublic({ ministry: 'Whole Church' }), false);
  assert.equal(isPublic({ public: false, ministry: 'Whole Church' }), false);
  assert.ok(!/ex\.public\s*=/.test(src), 'no per-occurrence public override is written');
});

test('service worker does not cache /api/ responses', async () => {
  const src = readFileSync(path.join(appDir, 'sw.js'), 'utf8');
  assert.ok(/url\.pathname\.indexOf\('\/api\/'\) === 0\) return;/.test(src));
});

test('reminder cron: allPublic reminders follow the series doc flag only', async () => {
  const log = []; const restore = installFetch(log);
  try {
    // Reminder fires when start - offset is in (now-15min, now]; offset 1440 => start ~= now + 1 day.
    const start = new Date(Date.now() + 1440 * 60000 - 5 * 60000);
    const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hour12: false }).format(start);
    const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(start);
    EVENTS.forEach(e => { e.time = hhmm; if (!e.recurrence) e.date = dayKey; });
    // recurring series: start today so an occurrence lands on dayKey (daily)
    EVENTS.filter(e => e.recurrence).forEach(e => { e.recurrence = { ...e.recurrence, freq: 'daily' }; e.date = dayKey; e.exceptions = e.id === 'pubSeriesOccPrivate' ? { [dayKey]: { public: false } } : (e.id === 'privSeriesOccPublic' ? { [dayKey]: { public: true } } : undefined); });
    // run via the manual trigger is secret-protected; call scheduled() instead
    let p; const ctx = { waitUntil(x) { p = x; } };
    await worker.scheduled({ scheduledTime: Date.now() }, { FCM_SERVICE_ACCOUNT: SA }, ctx);
    const summary = await p;
    // T1: the FCM path must really run (token lookup + send), not just the log claims.
    assert.equal(summary.sent, 3);
    assert.equal(log.filter(l => l.url.includes('fcm.googleapis.com')).length, 3);
    assert.ok(log.some(l => l.url.includes('/fcmTokens')), 'token subcollection was read');
    const claims = log.filter(l => l.url.includes('pushReminderLog') && l.method === 'POST').map(l => decodeURIComponent(new URL(l.url).searchParams.get('documentId')));
    const series = claims.map(c => c.split('_')[0]).sort();
    assert.deepEqual(series, ['pubMusic', 'pubSeriesOccPrivate', 'pubWC']);
  } finally { restore(); }
});

test('L1/L1b: reminder cron only includes profiles with approved === true (admins included)', async () => {
  const log = []; const restore = installFetch(log);
  try {
    const start = new Date(Date.now() + 1440 * 60000 - 5 * 60000);
    const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hour12: false }).format(start);
    const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(start);
    EVENTS.forEach(e => { e.time = hhmm; if (!e.recurrence) e.date = dayKey; });
    const prefs = { enabled: true, allPublic: true, offsets: [1440] };
    USERS = [
      { id: 'okApproved', approved: true, role: 'member', reminderPrefs: prefs },
      { id: 'noApprovedField', role: 'member', reminderPrefs: prefs },
      { id: 'pendingFalse', approved: false, role: 'member', reminderPrefs: prefs },
      { id: 'adminNoField', role: 'admin', reminderPrefs: prefs },
      { id: 'adminSuspended', approved: false, role: 'admin', reminderPrefs: prefs },
      { id: 'adminApproved', approved: true, role: 'admin', reminderPrefs: prefs },
    ];
    let p; const ctx = { waitUntil(x) { p = x; } };
    await worker.scheduled({ scheduledTime: Date.now() }, { FCM_SERVICE_ACCOUNT: SA }, ctx);
    const summary = await p;
    assert.equal(summary.subscribers, 2);
    const claims = log.filter(l => l.url.includes('pushReminderLog') && l.method === 'POST').map(l => decodeURIComponent(new URL(l.url).searchParams.get('documentId')));
    const uids = [...new Set(claims.map(c => c.split('_').pop()))].sort();
    assert.deepEqual(uids, ['adminApproved', 'okApproved']);
    // T1: each approved subscriber gets the 3 public reminders actually sent through FCM.
    assert.equal(summary.sent, 6);
    const sends = log.filter(l => l.url.includes('fcm.googleapis.com'));
    assert.equal(sends.length, 6);
    const tokenReads = [...new Set(log.filter(l => l.url.includes('/fcmTokens')).map(l => l.url.match(/users\/([^/]+)\/fcmTokens/)[1]))].sort();
    assert.deepEqual(tokenReads, ['adminApproved', 'okApproved']);
  } finally { USERS = null; restore(); }
});
