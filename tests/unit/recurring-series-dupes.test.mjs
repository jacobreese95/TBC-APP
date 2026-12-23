// fix/recurring-series-dupes: saving or re-saving a recurring series must be idempotent
// and never re-copy existing scheduleRequest copies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const recurSrc = readFileSync(path.resolve(here, '../../TBC-APP/calendar-recurrence.js'), 'utf8');
const uiSrc = readFileSync(path.resolve(here, '../../TBC-APP/calendar-recurrence-ui.js'), 'utf8');

function loadRecurrence() {
  const ctx = { window: {} };
  vm.runInNewContext(recurSrc, ctx);
  return ctx.window.TBCRecurrence;
}

function makeFakeDb(initialReqs) {
  const store = new Map();
  let autoN = 0;
  for (const [id, data] of Object.entries(initialReqs || {})) {
    store.set(id, structuredClone(data));
  }
  function makeSnap(docs) {
    return {
      docs,
      empty: docs.length === 0,
      size: docs.length,
      forEach(fn) { docs.forEach(fn); },
    };
  }
  function query(col, filters = []) {
    return {
      where(f, op, v) { return query(col, filters.concat([[f, op, v]])); },
      async get() {
        const docs = [];
        for (const [id, data] of store.entries()) {
          if (filters.every(([f, op, v]) => op === '==' && data[f] === v)) {
            docs.push({ id, ref: { id }, data: () => structuredClone(data) });
          }
        }
        return makeSnap(docs);
      },
      doc(id) { return { id: id || ('auto_' + (++autoN)) }; },
    };
  }
  const db = {
    collection(col) { return query(col); },
    batch() {
      const ops = [];
      return {
        set(ref, data) { ops.push([ref.id, structuredClone(data)]); },
        async commit() { for (const [id, data] of ops) store.set(id, data); },
      };
    },
    _store: store,
  };
  return db;
}

function loadSeriesHelpers(db, actorUid = 'leader-1') {
  const R = loadRecurrence();
  const extract = (sig) => {
    const idx = uiSrc.indexOf(sig);
    assert.ok(idx !== -1, 'found ' + sig);
    let depth = 0, i = uiSrc.indexOf('{', idx);
    for (; i < uiSrc.length; i++) {
      if (uiSrc[i] === '{') depth++;
      else if (uiSrc[i] === '}') { if (--depth === 0) break; }
    }
    return uiSrc.slice(idx, i + 1);
  };
  const code = [
    'var MAX_SERIES_REQUESTS = 60;',
    extract('function seriesOccurrences('),
    extract('function isSeriesRequestCopy('),
    extract('function seriesRequestKey('),
    extract('function seriesRequestDocId('),
    extract('function planSeriesRequestCopies('),
    extract('async function createSeriesRequests('),
    '({ createSeriesRequests, planSeriesRequestCopies, isSeriesRequestCopy, seriesRequestKey, seriesRequestDocId })',
  ].join('\n');
  return vm.runInNewContext(code, {
    R,
    db,
    auth: actorUid ? { currentUser: { uid: actorUid } } : { currentUser: null },
    console,
  });
}

test('calling createSeriesRequests 5 times produces exactly 1 request per date (never multiplies copies)', async () => {
  const db = makeFakeDb({
    orig1: {
      eventId: 'series-1', date: '2027-02-07', title: 'LOADTEST-feat-m1',
      ministry: 'Music Ministry', assignedToUid: 'm1', assignedToName: 'LOADTEST-feat-m1',
      isSongLead: true, status: 'pending', createdByUid: 'leader-1',
    },
  });
  const { createSeriesRequests } = loadSeriesHelpers(db, 'leader-1');
  const seriesData = { date: '2027-02-07', ministry: 'Music Ministry', title: 'LOADTEST-feat-m1' };
  const rule = { freq: 'weekly', interval: 1, byWeekday: [0], count: 4 };

  for (let i = 0; i < 5; i++) {
    await createSeriesRequests('series-1', seriesData, rule);
  }

  const all = [...db._store.values()];
  assert.equal(all.length, 4, '1 master + 3 future copies');
  const dates = all.map((r) => r.occurrenceDate || r.date).sort();
  assert.deepEqual(dates, ['2027-02-07', '2027-02-14', '2027-02-21', '2027-02-28']);
  const copies = all.filter((r) => r.seriesId);
  assert.equal(copies.length, 3);
  for (const c of copies) {
    assert.equal(c.seriesId, 'series-1');
    assert.equal(c.eventId, 'series-1');
    assert.equal(c.occurrenceDate, c.date);
  }
});

test('concurrent createSeriesRequests calls write deterministic IDs and create zero duplicates', async () => {
  const db = makeFakeDb({
    orig1: {
      eventId: 'series-race', date: '2027-03-07', title: 'LOADTEST Race',
      ministry: 'Music Ministry', assignedToUid: 'm1', status: 'pending', createdByUid: 'leader-1',
    },
  });
  const { createSeriesRequests } = loadSeriesHelpers(db, 'leader-1');
  const seriesData = { date: '2027-03-07', ministry: 'Music Ministry' };
  const rule = { freq: 'weekly', interval: 1, byWeekday: [0], count: 4 };

  await Promise.all([
    createSeriesRequests('series-race', seriesData, rule),
    createSeriesRequests('series-race', seriesData, rule),
    createSeriesRequests('series-race', seriesData, rule),
  ]);

  assert.equal(db._store.size, 4);
  const dates = [...db._store.values()].map((r) => r.occurrenceDate || r.date).sort();
  assert.deepEqual(dates, ['2027-03-07', '2027-03-14', '2027-03-21', '2027-03-28']);
});

test('skips legacy auto-ID copies, preserves assignee responses, skips moved and cancelled dates, and adds only new dates when extended', async () => {
  const db = makeFakeDb({
    orig1: {
      eventId: 'series-2', date: '2027-04-04', title: 'LOADTEST Edit',
      ministry: 'Music Ministry', assignedToUid: 'm1', status: 'pending', createdByUid: 'leader-1',
    },
    legacyAutoCopy1: {
      eventId: 'series-2', seriesId: 'series-2', date: '2027-04-11', occurrenceDate: '2027-04-11',
      title: 'LOADTEST Edit', ministry: 'Music Ministry', assignedToUid: 'm1',
      status: 'available', respondedAt: '2026-12-22T00:00:00Z', createdByUid: 'leader-1',
    },
    legacyMovedCopy2: {
      eventId: 'series-2', seriesId: 'series-2', date: '2027-04-20', occurrenceDate: '2027-04-18',
      title: 'LOADTEST Edit', ministry: 'Music Ministry', assignedToUid: 'm1',
      status: 'pending', createdByUid: 'leader-1',
    },
  });
  const { createSeriesRequests } = loadSeriesHelpers(db, 'leader-2');
  const seriesData = {
    date: '2027-04-04',
    ministry: 'Music Ministry',
    exceptions: { '2027-04-25': { cancelled: true } },
  };
  // Extended to 5 occurrences: Apr 4 (orig), Apr 11 (existing available), Apr 18 (moved to Apr 20), Apr 25 (cancelled), May 2 (new!)
  const rule = { freq: 'weekly', interval: 1, byWeekday: [0], count: 5 };

  await createSeriesRequests('series-2', seriesData, rule);
  await createSeriesRequests('series-2', seriesData, rule);

  assert.equal(db._store.size, 4, 'orig + Apr 11 + moved Apr 18 + new May 2 (Apr 25 cancelled)');
  // Existing response preserved
  assert.equal(db._store.get('legacyAutoCopy1').status, 'available');
  assert.equal(db._store.get('legacyAutoCopy1').respondedAt, '2026-12-22T00:00:00Z');
  // Moved occurrence not duplicated
  const apr18 = [...db._store.values()].filter((r) => (r.occurrenceDate || r.date) === '2027-04-18');
  assert.equal(apr18.length, 1);
  assert.equal(apr18[0].date, '2027-04-20');
  // Cancelled date skipped
  const apr25 = [...db._store.values()].filter((r) => (r.occurrenceDate || r.date) === '2027-04-25');
  assert.equal(apr25.length, 0);
  // New date created with current actor as createdByUid
  const may2 = [...db._store.values()].filter((r) => r.occurrenceDate === '2027-05-02');
  assert.equal(may2.length, 1);
  assert.equal(may2[0].createdByUid, 'leader-2');
  assert.equal(may2[0].status, 'pending');
});

test('multi-role assignments for the same person create 1 copy per role per date and 0 duplicates on re-save', async () => {
  const db = makeFakeDb({
    rSound: {
      eventId: 'series-media', date: '2027-05-02', title: 'Media Sunday',
      ministry: 'Media', role: 'Sound', assignedToUid: 'm1', status: 'pending', createdByUid: 'leader-1',
    },
    rCamera: {
      eventId: 'series-media', date: '2027-05-02', title: 'Media Sunday',
      ministry: 'Media', role: 'Camera', assignedToUid: 'm1', status: 'pending', createdByUid: 'leader-1',
    },
  });
  const { createSeriesRequests } = loadSeriesHelpers(db, 'leader-1');
  const seriesData = { date: '2027-05-02', ministry: 'Media' };
  const rule = { freq: 'weekly', interval: 1, byWeekday: [0], count: 3 };

  for (let i = 0; i < 4; i++) {
    await createSeriesRequests('series-media', seriesData, rule);
  }

  assert.equal(db._store.size, 6, '2 roles x 3 dates');
  const keys = [...db._store.values()].map((r) => r.role + '@' + (r.occurrenceDate || r.date)).sort();
  assert.deepEqual(keys, [
    'Camera@2027-05-02', 'Camera@2027-05-09', 'Camera@2027-05-16',
    'Sound@2027-05-02', 'Sound@2027-05-09', 'Sound@2027-05-16',
  ]);
});
