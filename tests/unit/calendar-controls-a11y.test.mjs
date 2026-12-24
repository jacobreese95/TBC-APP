// Calendar ministry filters: aria-pressed and focus kept after toggle (ux/calendar-controls-a11y).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP');
const js = fs.readFileSync(path.join(root, 'calendar-app-part1a1.js'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

test('filter buttons expose aria-pressed and a ministry data attribute', () => {
  assert.match(js, /btn\.setAttribute\('aria-pressed',selectedFilters\.has\(ministry\)\?'true':'false'\)/);
  assert.match(js, /btn\.setAttribute\('data-ministry',ministry\)/);
});

test('toggling a focused filter restores focus to the rebuilt button', () => {
  assert.match(js, /const hadFocus=document\.activeElement===btn;/);
  assert.match(js, /if\(hadFocus\)\{const again=/);
});

test('no precached file involved: calendar-app-part1a1.js is not in sw.js', () => {
  assert.doesNotMatch(sw, /calendar-app-part1a1\.js/);
});
