import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const people = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP/soul-people.js'));

test('person search, prayer flag, and decision labels', () => {
  assert.equal(people.personName({ firstName: 'LOADTEST', lastName: 'Ann' }), 'LOADTEST Ann');
  assert.equal(people.matchesSearch({ firstName: 'LOADTEST', notes: 'porch' }, 'porch'), true);
  assert.equal(people.matchesSearch({ firstName: 'LOADTEST' }, 'zzz'), false);
  assert.equal(people.prayerActive(false), false);
  assert.equal(people.prayerActive({ text: 'LOADTEST pray', active: true }), true);
  assert.equal(people.decisionLabel('salvation'), 'Salvation');
  assert.deepEqual(people.AGE_GROUPS, ['adult', 'teen']);
});
