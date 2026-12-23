// test/recurrence-parity: worker.js carries its own copy of calendar-recurrence.js (used by the
// reminder cron and, from feat/public-feed-occurrences on, the public feed). These tests fail when
// the two copies drift apart, in source or in behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '../../TBC-APP');
const require = createRequire(import.meta.url);
const client = require(path.join(appDir, 'calendar-recurrence.js'));

function embeddedSource() {
  const lines = readFileSync(path.join(appDir, 'worker.js'), 'utf8').split('\n');
  const start = lines.findIndex(l => l === 'const recurrenceModule = { exports: {} };');
  assert.ok(start >= 0, 'recurrenceModule declaration found in worker.js');
  assert.equal(lines[start + 1], '(function (module) {', 'embedded copy starts right after the declaration');
  const end = lines.indexOf('})(recurrenceModule);', start);
  assert.ok(end > start, 'embedded copy end found');
  return lines.slice(start + 2, end).join('\n');
}

function embeddedModule() {
  const mod = { exports: {} };
  vm.runInNewContext('(function (module) {\n' + embeddedSource() + '\n})(recurrenceModule);', { recurrenceModule: mod });
  return mod.exports;
}

// Compare by JSON so objects from the vm realm (different prototypes) compare by value.
const same = (a, b, msg) => assert.equal(JSON.stringify(a === undefined ? null : a), JSON.stringify(b === undefined ? null : b), msg);
const norm = s => s.replace(/\r\n/g, '\n').split('\n').map(l => l.replace(/\s+$/, '')).join('\n').trim();

test('parity: the worker.js copy of calendar-recurrence.js is identical in source', () => {
  const file = readFileSync(path.join(appDir, 'calendar-recurrence.js'), 'utf8');
  assert.equal(norm(embeddedSource()), norm(file), 'worker.js recurrence copy differs from calendar-recurrence.js; update both');
});

test('parity: both copies expose the same API', () => {
  const emb = embeddedModule();
  same(Object.keys(emb).sort(), Object.keys(client).sort());
});

// Deterministic sample of rules and series.
function* samples() {
  const starts = ['2026-01-01', '2026-01-31', '2026-02-28', '2026-03-08', '2026-11-01', '2027-01-12', '2028-02-29'];
  const rules = [
    { freq: 'daily', interval: 1 },
    { freq: 'daily', interval: 3, count: 10 },
    { freq: 'weekly', interval: 1 },
    { freq: 'weekly', interval: 2, byWeekday: [0, 3] },
    { freq: 'weekly', interval: 1, byWeekday: [1, 2, 3, 4, 5], until: '2026-06-30' },
    { freq: 'monthly', interval: 1, monthlyMode: 'date' },
    { freq: 'monthly', interval: 1, monthlyMode: 'nthWeekday', nth: 2, weekday: 2 },
    { freq: 'monthly', interval: 3, monthlyMode: 'nthWeekday', nth: -1, weekday: 5, count: 6 },
    { freq: 'none' },
    null,
  ];
  for (const s of starts) for (const r of rules) yield [s, r];
}

test('parity: normalizeRule, occurrenceDates, lastPossibleDate and describe agree', () => {
  const emb = embeddedModule();
  let n = 0;
  for (const [start, rule] of samples()) {
    same(emb.normalizeRule(rule), client.normalizeRule(rule));
    const nr = client.normalizeRule(rule);
    if (nr) {
      same(emb.occurrenceDates(start, nr, '2028-12-31'), client.occurrenceDates(start, nr, '2028-12-31'));
      assert.equal(emb.lastPossibleDate(start, rule), client.lastPossibleDate(start, rule));
    }
    assert.equal(emb.describe(rule, start), client.describe(rule, start));
    n++;
  }
  assert.ok(n >= 70);
});

test('parity: expandEvent and expandAll agree, including cancellations and moves', () => {
  const emb = embeddedModule();
  const events = [];
  let i = 0;
  for (const [start, rule] of samples()) {
    const id = 'e' + (i++);
    const exceptions = {};
    const nr = client.normalizeRule(rule);
    if (nr) {
      const occ = client.occurrenceDates(start, nr, '2028-12-31');
      if (occ[1]) exceptions[occ[1]] = { cancelled: true };
      if (occ[2]) exceptions[occ[2]] = { date: occ[2].slice(0, 8) + '01', title: 'Moved', time: '19:00' };
      if (occ[3]) exceptions[occ[3]] = { date: '2026-02-10', description: 'Moved earlier' };
    }
    events.push({ id, title: 'Event ' + id, date: start, time: i % 2 ? '18:00' : null, recurrence: rule, exceptions });
  }
  const ranges = [['2026-01-01', '2026-03-31'], ['2026-10-15', '2027-02-15'], ['2027-01-01', '2028-06-30']];
  for (const [a, b] of ranges) {
    same(emb.expandAll(events, a, b), client.expandAll(events, a, b), 'expandAll differs for ' + a + '..' + b);
    events.forEach(ev => same(emb.expandEvent(ev, a, b), client.expandEvent(ev, a, b)));
  }
});
