// Calendar day cells and day modal keyboard access (ux/day-modal-a11y): static checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP');
const js = fs.readFileSync(path.join(root, 'calendar-app-part1a1.js'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

test('day cells are focusable buttons that open with Enter or Space', () => {
  assert.match(js, /cell\.tabIndex=0;/);
  assert.match(js, /cell\.setAttribute\('role','button'\)/);
  assert.match(js, /e\.key==='Enter'\|\|e\.key===' '\|\|e\.key==='Spacebar'/);
});

test('day modal gets dialog semantics, Escape close, Tab trap and focus return', () => {
  assert.match(js, /content\.setAttribute\('role','dialog'\)/);
  assert.match(js, /content\.setAttribute\('aria-modal','true'\)/);
  assert.match(js, /content\.setAttribute\('aria-labelledby','day-modal-title'\)/);
  assert.match(js, /e\.key==='Escape'/);
  assert.match(js, /scopeOpen\(\)/);
  assert.match(js, /window\.tbcDayModalClosed=function/);
});

test('precached calendar.html unchanged, so sw stays at the version main has', () => {
  assert.match(sw, /CACHE_NAME = 'tbc-app-v[0-9]+'/);
  assert.doesNotMatch(sw, /calendar-app-part1a1\.js/);
});
