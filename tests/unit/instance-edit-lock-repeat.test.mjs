// Single-occurrence edits lock every repeat control (ux/instance-edit-lock-repeat): static checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP');
const js = fs.readFileSync(path.join(root, 'calendar-recurrence-ui.js'), 'utf8');

test('instance edit locks interval, end, until, count and weekday buttons', () => {
  assert.match(js, /function setRepeatLocked\(locked\)/);
  assert.match(js, /\['recur-interval', 'recur-end', 'recur-until', 'recur-count'\]/);
  assert.match(js, /setRepeatLocked\(scope === 'instance'\);/);
});

test('resetForm unlocks the repeat controls again', () => {
  const reset = js.slice(js.indexOf('function resetForm()'), js.indexOf('function resetForm()') + 400);
  assert.match(reset, /setRepeatLocked\(false\);/);
});

test('disabled weekday buttons ignore clicks', () => {
  assert.match(js, /if \(b\.disabled\) return; b\.classList\.toggle\('on'\)/);
});
