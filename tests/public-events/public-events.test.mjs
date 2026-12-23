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

// Occurrence ids: series occurrences are '<seriesId>@<originalDate>'; one-off events keep the doc id.
const seriesIds = ev => [...new Set(ev.map(e => e.seriesId || e.id))].sort();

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
let EVENTS_OVERRIDE = null; // optional override of the events list (feed tests)
function installFetch(log) {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    log.push({ url, method });
    const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('https://oauth2.googleapis.com/token')) return J({ access_token: 'fake', expires_in: 3600 });
    if (url.includes('/documents/events?')) return J({ documents: (EVENTS_OVERRIDE || EVENTS).map(e => { const { id, ...d } = e; return doc('events', id, d); }) });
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
    const ids = seriesIds(j.events);
    assert.deepEqual(ids, ['pubMusic', 'pubSeriesOccPrivate', 'pubWC']);
    assert.equal(j.view, 'occurrences');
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
    const allowed = new Set(['id', 'title', 'date', 'time', 'ministry', 'description', 'location', 'start', 'end', 'endTime', 'public', 'allDay',
      'seriesId', 'occurrenceDate', 'isRecurring', 'isException']);
    j.events.forEach(e => Object.keys(e).forEach(k => assert.ok(allowed.has(k), 'unexpected field ' + k)));
    // The TM occurrence of the public series carries the exception's time override (normalized), nothing private.
    // TM is not a weekly occurrence date, so the series' own occurrences carry no override.
    const occs = j.events.filter(e => e.seriesId === 'pubSeriesOccPrivate');
    assert.ok(occs.length >= 12, 'weekly occurrences in the 90-day window');
    occs.forEach(e => assert.equal(e.time, null));
    // ?view=series keeps the old shape, including whitelisted exceptions.
    const rs = await worker.fetch(new Request('https://app.example/api/public-events?view=series'), { FCM_SERVICE_ACCOUNT: SA }, {});
    const ts = await rs.text();
    for (const s of ['Jane Doe', 'uid-jane', 'private note', 'hidden', 'assignedUids', '"secret"']) assert.ok(!ts.includes(s), 'leaked (series): ' + s);
    const js = JSON.parse(ts);
    assert.equal(js.view, 'series');
    const seriesAllowed = new Set(['id', 'title', 'date', 'time', 'ministry', 'description', 'location', 'start', 'end', 'endTime', 'recurEnd', 'recurrence', 'exceptions', 'public', 'allDay']);
    js.events.forEach(e => Object.keys(e).forEach(k => assert.ok(seriesAllowed.has(k), 'unexpected field ' + k)));
    const series = js.events.find(e => e.id === 'pubSeriesOccPrivate');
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
      const rows = (EVENTS_OVERRIDE || EVENTS).filter(e => e.public === true).map(e => { const { id, ...d } = e; return { document: doc('events', id, d) }; });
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
    assert.deepEqual(seriesIds(j.events), ['pubMusic', 'pubSeriesOccPrivate', 'pubWC']);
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

// ---- Feed shape: dedupe, time mapping, sort (Dec 22 investigation of the main site Events page) ----
async function feed(docs, env = { FCM_SERVICE_ACCOUNT: SA }, query = '') {
  const log = []; const restore = installFetch(log);
  EVENTS_OVERRIDE = docs;
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events' + query), env, {});
    assert.equal(res.status, 200);
    return (await res.json()).events;
  } finally { EVENTS_OVERRIDE = null; restore(); }
}
const monthly = { title: 'Monthly 2nd Tue', ministry: 'Whole Church', public: true, date: '2027-01-12', time: null,
  recurrence: { freq: 'monthly', interval: 1, monthlyMode: 'nthWeekday', nth: 2, weekday: 2, until: null, count: null }, exceptions: {} };
const daily = { title: 'Daily 3x', ministry: 'Whole Church', public: true, date: '2027-01-20', time: null, recurEnd: '2027-01-22',
  recurrence: { freq: 'daily', interval: 1, until: null, count: 3 }, exceptions: {} };
const LIVE_LIKE = [
  { id: '0xQjMVCDbcaG2Travmxh', ...daily }, { id: '3PaNmLqAanXmgvcHwHgD', ...monthly }, { id: '6IOc1dIAiGNEpuP6VLRb', ...monthly },
  { id: '6cL9z7CYOIVifxyj2W9k', ...daily }, { id: 'T1Xpb585RVUP81S1CG1m', ...monthly }, { id: 'bqSy1vCktmV9ADevJiV3', ...daily },
];

test('feed dedupe: separate docs with the same title/date/rule are distinct events and are all kept', async () => {
  const ev = await feed(LIVE_LIKE);
  // 3 monthly docs x 3 occurrences (Jan 12, Feb 9, Mar 9) + 3 daily docs x 3 occurrences (Jan 20-22)
  assert.equal(ev.length, 18);
  assert.deepEqual(seriesIds(ev), LIVE_LIKE.map(e => e.id).sort());
  assert.equal(new Set(ev.map(e => e.id)).size, 18);
});

test('feed dedupe: the same doc id listed twice is returned once', async () => {
  const ev = await feed([LIVE_LIKE[0], LIVE_LIKE[1], LIVE_LIKE[0]]);
  assert.deepEqual(seriesIds(ev), ['0xQjMVCDbcaG2Travmxh', '3PaNmLqAanXmgvcHwHgD']);
  assert.equal(ev.filter(e => e.seriesId === '0xQjMVCDbcaG2Travmxh').length, 3);
  const s = await feed([LIVE_LIKE[0], LIVE_LIKE[1], LIVE_LIKE[0]], undefined, '?view=series');
  assert.deepEqual(s.map(e => e.id), ['3PaNmLqAanXmgvcHwHgD', '0xQjMVCDbcaG2Travmxh']);
});

test('feed: recurring series are expanded into one entry per occurrence by default', async () => {
  const ev = await feed([{ id: 'wk', title: 'Weekly', ministry: 'Whole Church', public: true, date: '2027-01-06', recurrence: { freq: 'weekly', interval: 1, count: 6 } }]);
  assert.deepEqual(ev.map(e => e.date), ['2027-01-06', '2027-01-13', '2027-01-20', '2027-01-27', '2027-02-03', '2027-02-10']);
  assert.deepEqual(ev.map(e => e.id), ['2027-01-06', '2027-01-13', '2027-01-20', '2027-01-27', '2027-02-03', '2027-02-10'].map(d => 'wk@' + d));
  ev.forEach(e => { assert.equal(e.seriesId, 'wk'); assert.equal(e.isRecurring, true); assert.equal(e.recurrence, undefined); assert.equal(e.exceptions, undefined); });
});

test('?view=series: recurring series are returned once each, not expanded (old format)', async () => {
  const ev = await feed([{ id: 'wk', title: 'Weekly', ministry: 'Whole Church', public: true, date: '2027-01-06', recurrence: { freq: 'weekly', interval: 1, count: 6 } }], undefined, '?view=series');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].id, 'wk');
  assert.equal(ev[0].recurrence.count, 6);
});

test('feed time mapping: HH:MM kept, legacy shapes normalized, null/absent time -> null with allDay true', async () => {
  const base = { ministry: 'Whole Church', public: true, date: '2027-02-01' };
  const ev = await feed([
    { id: 'a', title: 'Plain', ...base, time: '19:00' },
    { id: 'b', title: 'Twelve hour', ...base, time: '7:05 PM' },
    { id: 'c', title: 'Seconds', ...base, time: '9:30:00' },
    { id: 'd', title: 'Null time', ...base, time: null },
    { id: 'e', title: 'No time field', ...base },
    { id: 'f', title: 'Legacy startTime', ...base, startTime: '18:15' },
    { id: 'g', title: 'Garbage', ...base, time: 'soon' },
    { id: 'h', title: 'Explicit null beats legacy', ...base, time: null, startTime: '08:00' },
  ]);
  const by = Object.fromEntries(ev.map(e => [e.id, e]));
  assert.equal(by.a.time, '19:00'); assert.equal(by.a.allDay, false);
  assert.equal(by.b.time, '19:05');
  assert.equal(by.c.time, '09:30');
  assert.equal(by.d.time, null); assert.equal(by.d.allDay, true);
  assert.equal(by.e.time, null); assert.equal(by.e.allDay, true);
  assert.equal(by.f.time, '18:15'); assert.equal(by.f.allDay, false);
  assert.equal(by.g.time, null);
  assert.equal(by.h.time, null);
});

test('feed sort: by date, then untimed first, then time, then title, then id (stable)', async () => {
  const ev = await feed([
    { id: 'z2', title: 'Late', ministry: 'Whole Church', public: true, date: '2027-03-02', time: '19:00' },
    { id: 'm2', title: 'Evening', ministry: 'Whole Church', public: true, date: '2027-03-01', time: '19:00' },
    { id: 'm3', title: 'Morning', ministry: 'Whole Church', public: true, date: '2027-03-01', time: '09:00' },
    { id: 'm1', title: 'Untimed', ministry: 'Whole Church', public: true, date: '2027-03-01', time: null },
    { id: 'e1', title: 'Earlier day', ministry: 'Whole Church', public: true, date: '2027-02-20', time: '20:00' },
    { id: 'tb', title: 'Same time B', ministry: 'Whole Church', public: true, date: '2027-03-01', time: '09:00' },
  ].concat(LIVE_LIKE));
  assert.deepEqual(ev.map(e => e.id), [
    '3PaNmLqAanXmgvcHwHgD@2027-01-12', '6IOc1dIAiGNEpuP6VLRb@2027-01-12', 'T1Xpb585RVUP81S1CG1m@2027-01-12',
    '0xQjMVCDbcaG2Travmxh@2027-01-20', '6cL9z7CYOIVifxyj2W9k@2027-01-20', 'bqSy1vCktmV9ADevJiV3@2027-01-20',
    '0xQjMVCDbcaG2Travmxh@2027-01-21', '6cL9z7CYOIVifxyj2W9k@2027-01-21', 'bqSy1vCktmV9ADevJiV3@2027-01-21',
    '0xQjMVCDbcaG2Travmxh@2027-01-22', '6cL9z7CYOIVifxyj2W9k@2027-01-22', 'bqSy1vCktmV9ADevJiV3@2027-01-22',
    '3PaNmLqAanXmgvcHwHgD@2027-02-09', '6IOc1dIAiGNEpuP6VLRb@2027-02-09', 'T1Xpb585RVUP81S1CG1m@2027-02-09',
    'e1', 'm1', 'm3', 'tb', 'm2', 'z2',
    '3PaNmLqAanXmgvcHwHgD@2027-03-09', '6IOc1dIAiGNEpuP6VLRb@2027-03-09', 'T1Xpb585RVUP81S1CG1m@2027-03-09']);
  const s = await feed([
    { id: 'z2', title: 'Late', ministry: 'Whole Church', public: true, date: '2027-03-02', time: '19:00' },
    { id: 'm2', title: 'Evening', ministry: 'Whole Church', public: true, date: '2027-03-01', time: '19:00' },
    { id: 'm3', title: 'Morning', ministry: 'Whole Church', public: true, date: '2027-03-01', time: '09:00' },
    { id: 'm1', title: 'Untimed', ministry: 'Whole Church', public: true, date: '2027-03-01', time: null },
    { id: 'e1', title: 'Earlier day', ministry: 'Whole Church', public: true, date: '2027-02-20', time: '20:00' },
    { id: 'tb', title: 'Same time B', ministry: 'Whole Church', public: true, date: '2027-03-01', time: '09:00' },
  ].concat(LIVE_LIKE), undefined, '?view=series');
  assert.deepEqual(s.map(e => e.id), [
    '3PaNmLqAanXmgvcHwHgD', '6IOc1dIAiGNEpuP6VLRb', 'T1Xpb585RVUP81S1CG1m',
    '0xQjMVCDbcaG2Travmxh', '6cL9z7CYOIVifxyj2W9k', 'bqSy1vCktmV9ADevJiV3',
    'e1', 'm1', 'm3', 'tb', 'm2', 'z2']);
});

test('feed sort and public filter also apply on the unauthenticated runQuery fallback', async () => {
  const real = globalThis.fetch;
  EVENTS_OVERRIDE = LIVE_LIKE.concat([{ id: 'priv', title: 'Private', ministry: 'Whole Church', public: false, date: '2027-01-01' }, { id: 'legacy', title: 'Legacy WC', ministry: 'Whole Church', date: '2027-01-02' }]);
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/documents:runQuery')) {
      const rows = EVENTS_OVERRIDE.map(e => { const { id, ...d } = e; return { document: doc('events', id, d) }; });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    return new Response('{}', { status: 500 });
  };
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events'), {}, {});
    const j = await res.json();
    assert.equal(j.events.length, 18);
    assert.deepEqual(seriesIds(j.events), ['0xQjMVCDbcaG2Travmxh', '3PaNmLqAanXmgvcHwHgD', '6IOc1dIAiGNEpuP6VLRb', '6cL9z7CYOIVifxyj2W9k', 'T1Xpb585RVUP81S1CG1m', 'bqSy1vCktmV9ADevJiV3']);
    assert.deepEqual(j.events.slice(0, 3).map(e => e.date), ['2027-01-12', '2027-01-12', '2027-01-12']);
  } finally { EVENTS_OVERRIDE = null; globalThis.fetch = real; }
});

// ---- Default feed: upcoming occurrences (feat/public-feed-occurrences) ----
import { mock } from 'node:test';

async function feedAt(iso, docs, query = '', env = { FCM_SERVICE_ACCOUNT: SA }) {
  mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) });
  try { return await feedFull(docs, query, env); } finally { mock.timers.reset(); }
}
async function feedFull(docs, query = '', env = { FCM_SERVICE_ACCOUNT: SA }) {
  const log = []; const restore = installFetch(log);
  EVENTS_OVERRIDE = docs;
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events' + query), env, {});
    assert.equal(res.status, 200);
    return await res.json();
  } finally { EVENTS_OVERRIDE = null; restore(); }
}
const NOW = '2026-12-22T18:00:00Z'; // 12:00 PM CST, Chicago date 2026-12-22
const pub = (id, extra) => Object.assign({ id, title: id, ministry: 'Whole Church', public: true }, extra);
const dates = j => j.events.map(e => e.date);

test('occurrences: window metadata is today .. today + 90 days (Chicago)', async () => {
  const j = await feedAt(NOW, []);
  assert.equal(j.view, 'occurrences');
  assert.equal(j.from, '2026-12-22');
  assert.equal(j.to, '2027-03-22');
  assert.equal(j.days, 90);
});

test('occurrences: window edges are inclusive; past one-offs and events after day 90 are dropped', async () => {
  const j = await feedAt(NOW, [
    pub('past', { date: '2026-12-21' }),
    pub('today', { date: '2026-12-22' }),
    pub('day90', { date: '2027-03-22' }),
    pub('day91', { date: '2027-03-23' }),
    pub('nodate', {}),
  ]);
  assert.deepEqual(j.events.map(e => e.id), ['today', 'day90']);
  const s = await feedAt(NOW, [pub('past', { date: '2026-12-21' }), pub('day91', { date: '2027-03-23' })], '?view=series');
  assert.deepEqual(s.events.map(e => e.id).sort(), ['day91', 'past']);
});

test('occurrences: a weekly series that started months ago lists its upcoming dates, not its start date', async () => {
  // 2026-09-06 is a Sunday.
  const j = await feedAt(NOW, [pub('sun', { date: '2026-09-06', recurrence: { freq: 'weekly', interval: 1, byWeekday: [0] } })]);
  assert.equal(j.events[0].date, '2026-12-27');
  assert.ok(j.events.every(e => e.date >= '2026-12-22' && e.date <= '2027-03-22'));
  assert.equal(j.events.length, 13);
  assert.ok(!dates(j).includes('2026-09-06'));
});

test('occurrences: an occurrence today is included; earlier occurrences of the series are not', async () => {
  // Daily series starting 2026-12-20: 20th and 21st are past.
  const j = await feedAt(NOW, [pub('d', { date: '2026-12-20', recurrence: { freq: 'daily', interval: 1, count: 4 } })]);
  assert.deepEqual(dates(j), ['2026-12-22', '2026-12-23']);
});

test('occurrences: Chicago date decides "today" near midnight (UTC is already tomorrow)', async () => {
  // 2026-12-23T04:30Z = 2026-12-22 10:30 PM CST.
  const j = await feedAt('2026-12-23T04:30:00Z', [pub('today', { date: '2026-12-22' }), pub('yst', { date: '2026-12-21' })]);
  assert.equal(j.from, '2026-12-22');
  assert.deepEqual(j.events.map(e => e.id), ['today']);
  // 2026-12-23T06:30Z = 2026-12-23 12:30 AM CST.
  const k = await feedAt('2026-12-23T06:30:00Z', [pub('today', { date: '2026-12-22' })]);
  assert.equal(k.from, '2026-12-23');
  assert.deepEqual(k.events, []);
});

test('occurrences: DST transitions do not shift the window (spring forward, fall back)', async () => {
  // Spring forward 2027-03-14 02:00 CST -> 03:00 CDT. 06:30Z is 00:30 CST on Mar 14; 05:30Z is 23:30 CST on Mar 13.
  const a = await feedAt('2027-03-14T05:30:00Z', []);
  assert.equal(a.from, '2027-03-13'); assert.equal(a.to, '2027-06-11');
  const b = await feedAt('2027-03-14T08:30:00Z', []); // 03:30 CDT
  assert.equal(b.from, '2027-03-14'); assert.equal(b.to, '2027-06-12');
  const c = await feedAt('2027-03-15T04:30:00Z', []); // 23:30 CDT Mar 14 (UTC Mar 15)
  assert.equal(c.from, '2027-03-14');
  // Fall back 2026-11-01 02:00 CDT -> 01:00 CST. 05:30Z = 00:30 CDT Nov 1; 06:30Z = 00:30 CST Nov 1; 04:30Z = 23:30 CDT Oct 31.
  assert.equal((await feedAt('2026-11-01T04:30:00Z', [])).from, '2026-10-31');
  assert.equal((await feedAt('2026-11-01T05:30:00Z', [])).from, '2026-11-01');
  assert.equal((await feedAt('2026-11-01T06:30:00Z', [])).from, '2026-11-01');
  // A daily series across the spring DST change keeps one entry per calendar day.
  const d = await feedAt('2027-03-10T18:00:00Z', [pub('dst', { date: '2027-03-12', time: '19:00', recurrence: { freq: 'daily', interval: 1, count: 5 } })]);
  assert.deepEqual(dates(d), ['2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16']);
  d.events.forEach(e => assert.equal(e.time, '19:00'));
});

test('occurrences: cancelled occurrences are omitted', async () => {
  const j = await feedAt(NOW, [pub('wk', { date: '2027-01-06', recurrence: { freq: 'weekly', interval: 1, count: 4 },
    exceptions: { '2027-01-13': { cancelled: true } } })]);
  assert.deepEqual(dates(j), ['2027-01-06', '2027-01-20', '2027-01-27']);
});

test('occurrences: moved occurrences appear on their new date with overrides; moved out of the window is excluded', async () => {
  const j = await feedAt(NOW, [pub('wk', { title: 'Weekly', date: '2027-01-06', time: '18:00', recurrence: { freq: 'weekly', interval: 1, count: 4 },
    exceptions: {
      '2027-01-13': { date: '2027-01-15', time: '7:30 PM', title: 'Moved night' },
      '2027-01-27': { date: '2027-04-10' },
    } })]);
  assert.deepEqual(dates(j), ['2027-01-06', '2027-01-15', '2027-01-20']);
  const m = j.events.find(e => e.date === '2027-01-15');
  assert.equal(m.id, 'wk@2027-01-13');
  assert.equal(m.occurrenceDate, '2027-01-13');
  assert.equal(m.title, 'Moved night');
  assert.equal(m.time, '19:30');
  assert.equal(m.isException, true);
});

test('occurrences: an occurrence moved into the window from an original date before it is included', async () => {
  const j = await feedAt(NOW, [pub('wk', { date: '2026-12-01', recurrence: { freq: 'weekly', interval: 1, byWeekday: [2] },
    exceptions: { '2026-12-15': { date: '2026-12-23' } } })]);
  const m = j.events.find(e => e.occurrenceDate === '2026-12-15');
  assert.ok(m, 'moved-in occurrence present');
  assert.equal(m.date, '2026-12-23');
});

test('occurrences: count and until ends are respected; a series ended before today returns nothing', async () => {
  const j = await feedAt(NOW, [
    pub('cnt', { title: 'Count', date: '2027-01-04', recurrence: { freq: 'weekly', interval: 1, count: 2 } }),
    pub('unt', { title: 'Until', date: '2027-01-05', recurrence: { freq: 'weekly', interval: 1, until: '2027-01-19' } }),
    pub('ended', { title: 'Ended', date: '2026-10-01', recurrence: { freq: 'weekly', interval: 1, until: '2026-12-01' } }),
    pub('cntPast', { title: 'Count past', date: '2026-12-01', recurrence: { freq: 'daily', interval: 1, count: 3 } }),
  ]);
  assert.deepEqual(j.events.filter(e => e.seriesId === 'cnt').map(e => e.date), ['2027-01-04', '2027-01-11']);
  assert.deepEqual(j.events.filter(e => e.seriesId === 'unt').map(e => e.date), ['2027-01-05', '2027-01-12', '2027-01-19']);
  assert.equal(j.events.filter(e => e.seriesId === 'ended' || e.seriesId === 'cntPast').length, 0);
});

test('occurrences: monthly nth-weekday series gives the right next dates', async () => {
  const j = await feedAt(NOW, [pub('m', { date: '2026-06-09', recurrence: { freq: 'monthly', interval: 1, monthlyMode: 'nthWeekday', nth: 2, weekday: 2 } })]);
  assert.deepEqual(dates(j), ['2027-01-12', '2027-02-09', '2027-03-09']);
});

test('occurrences: non-public series never appear, and a legacy per-occurrence public flag is ignored', async () => {
  const j = await feedAt(NOW, [
    { id: 'priv', title: 'Private', ministry: 'Whole Church', public: false, date: '2027-01-06', recurrence: { freq: 'weekly', interval: 1 }, exceptions: { '2027-01-06': { public: true } } },
    { id: 'legacy', title: 'Legacy', ministry: 'Whole Church', date: '2027-01-06', recurrence: { freq: 'weekly', interval: 1 } },
  ]);
  assert.deepEqual(j.events, []);
});

test('occurrences: the unauthenticated fallback expands the same way', async () => {
  const real = globalThis.fetch;
  const docs = [pub('wk', { date: '2027-01-06', recurrence: { freq: 'weekly', interval: 1, count: 3 } }), pub('past', { date: '2026-01-01' })];
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes('/documents:runQuery')) return new Response(JSON.stringify(docs.map(e => { const { id, ...d } = e; return { document: doc('events', id, d) }; })), { status: 200 });
    return new Response('{}', { status: 500 });
  };
  mock.timers.enable({ apis: ['Date'], now: Date.parse(NOW) });
  try {
    const res = await worker.fetch(new Request('https://app.example/api/public-events'), {}, {});
    const j = await res.json();
    assert.equal(j.view, 'occurrences');
    assert.deepEqual(dates(j), ['2027-01-06', '2027-01-13', '2027-01-20']);
  } finally { mock.timers.reset(); globalThis.fetch = real; }
});

test('events.html has a guard against expanding occurrences twice', () => {
  const html = readFileSync(path.join(appDir, 'events.html'), 'utf8');
  assert.ok(/\(e\.recurrence \? series : plain\)/.test(html));
});

test('public feed excludes LOADTEST fixtures by title prefix or loadtest field (occurrences and series)', async () => {
  const docs = [
    { id: 'real1', title: 'Sunday Worship', ministry: 'Whole Church', public: true, date: '2027-01-10', time: '10:30' },
    { id: 'ltTitle1', title: 'LOADTEST-feat Monthly 2nd Tue', ministry: 'Whole Church', public: true, date: '2027-01-12', time: null },
    { id: 'ltTitle2', title: '  loadtest smoke event', ministry: 'Whole Church', public: true, date: '2027-01-13', time: null },
    { id: 'ltBool', title: 'Normal Title', ministry: 'Whole Church', public: true, date: '2027-01-14', loadtest: true },
    { id: 'ltStr', title: 'Another Title', ministry: 'Whole Church', public: true, date: '2027-01-15', loadtest: 'LOADTEST-feat' },
  ];
  const occ = await feed(docs);
  assert.deepEqual(occ.map(e => e.id), ['real1']);
  const ser = await feed(docs, undefined, '?view=series');
  assert.deepEqual(ser.map(e => e.id), ['real1']);
});
