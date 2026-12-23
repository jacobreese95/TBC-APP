// fix/recurrence-moved-cancel-requests: cancelling a moved occurrence also removes its volunteer requests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(path.resolve(here, '../../TBC-APP/calendar-recurrence-ui.js'), 'utf8');

function loadMatcher() {
  const m = src.match(/function requestForOccurrence\(r, occ, cur\) \{[\s\S]*?\n  \}/);
  assert.ok(m, 'requestForOccurrence found');
  return vm.runInNewContext(m[0] + '; requestForOccurrence');
}

test('series copy moved to another date still matches by occurrenceDate', () => {
  const f = loadMatcher();
  // Occurrence originally on 2027-01-13, moved to 2027-01-15: the copy keeps occurrenceDate.
  assert.equal(f({ date: '2027-01-15', occurrenceDate: '2027-01-13', seriesId: 's' }, '2027-01-13', '2027-01-15'), true);
});

test('unmoved series copy matches by occurrenceDate', () => {
  const f = loadMatcher();
  assert.equal(f({ date: '2027-01-20', occurrenceDate: '2027-01-20' }, '2027-01-20', '2027-01-20'), true);
});

test('requests of other occurrences are not matched, even if moved onto this date', () => {
  const f = loadMatcher();
  // Another occurrence (originally 2027-01-20) moved onto 2027-01-13.
  assert.equal(f({ date: '2027-01-13', occurrenceDate: '2027-01-20' }, '2027-01-13', '2027-01-13'), false);
  assert.equal(f({ date: '2027-01-27', occurrenceDate: '2027-01-27' }, '2027-01-13', '2027-01-15'), false);
});

test('first-occurrence originals (no occurrenceDate) match original or moved date', () => {
  const f = loadMatcher();
  assert.equal(f({ date: '2027-01-06' }, '2027-01-06', '2027-01-06'), true);
  assert.equal(f({ date: '2027-01-08' }, '2027-01-06', '2027-01-08'), true);
  assert.equal(f({ date: '2027-01-09' }, '2027-01-06', '2027-01-08'), false);
  assert.equal(f(null, '2027-01-06', '2027-01-06'), false);
});

test('cancelling one occurrence uses requestForOccurrence with the original and current dates', () => {
  assert.ok(/requestForOccurrence\(doc\.data\(\), inst\.occurrenceDate, inst\.date\)/.test(src));
  assert.ok(!/\(doc\.data\(\) \|\| \{\}\)\.date === inst\.occurrenceDate/.test(src));
});
