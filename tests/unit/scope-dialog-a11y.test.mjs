// Repeating-event scope dialog: visible above the day modal and keyboard/screen-reader friendly (ux/scope-dialog-a11y).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP');
const js = fs.readFileSync(path.join(root, 'calendar-recurrence-ui.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'calendar.html'), 'utf8');

test('scope dialog stacks above the day modal', () => {
  const m = html.match(/\.day-modal\{[^}]*z-index:(\d+)/);
  assert.ok(m, 'day modal z-index found');
  const z = js.match(/modal\.style\.zIndex = '(\d+)'/);
  assert.ok(z, 'scope dialog z-index found');
  assert.ok(Number(z[1]) > Number(m[1]), `scope ${z[1]} > day modal ${m[1]}`);
});

test('scope dialog has dialog semantics and a label', () => {
  assert.match(js, /c\.setAttribute\('role', 'dialog'\)/);
  assert.match(js, /c\.setAttribute\('aria-modal', 'true'\)/);
  assert.match(js, /c\.setAttribute\('aria-labelledby', 'recur-scope-title'\)/);
  assert.match(js, /h\.id = 'recur-scope-title'/);
});

test('scope dialog handles Escape, traps Tab, and returns focus', () => {
  assert.match(js, /e\.key === 'Escape'/);
  assert.match(js, /e\.key !== 'Tab'/);
  assert.match(js, /opener\.focus\(\)/);
  assert.match(js, /firstBtn\.focus\(\)/);
});
