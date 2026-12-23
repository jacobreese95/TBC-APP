// Desktop DM split view (ux/dm-desktop-split): static checks on the markup, CSS and script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('messages.html has the desktop split placeholder, hidden from assistive tech', () => {
  const html = read('messages.html');
  assert.match(html, /<section id="dm-split-placeholder"[^>]*aria-hidden="true"/);
  assert.match(html, /Choose a conversation from the list, or start a new message\./);
});

test('comms.css: placeholder hidden by default; split layout only from 900px; list stays visible beside the thread', () => {
  const css = read('comms.css');
  assert.match(css, /\.dm-split-placeholder \{ display: none; \}/);
  const i = css.indexOf('@media (min-width: 900px)');
  assert.ok(i > 0, 'desktop media query');
  const block = css.slice(i);
  assert.match(block, /grid-template-columns: minmax\(280px, 340px\) minmax\(0, 1fr\)/);
  assert.match(block, /\.dm-split > #dm-list-view\[hidden\]/);
  assert.match(block, /\.dm-split\.dm-split-idle > #dm-split-placeholder/);
  assert.match(block, /\.dm-conv\[aria-current="true"\]/);
  // Nothing outside the desktop media query turns the placeholder or split grid on.
  assert.doesNotMatch(css.slice(0, i), /dm-split-idle|dm-container\.dm-split/);
});

test('mobile-polish.css keeps hidden DM views hidden on phones', () => {
  assert.match(read('mobile-polish.css'), /\.dm-view\[hidden\],\s*\.dm-thread\[hidden\] \{ display: none !important; \}/);
});

test('messages-app.js marks the open conversation and the idle state', () => {
  const js = read('messages-app.js');
  assert.match(js, /function updateSplit\(\)/);
  assert.match(js, /setAttribute\('aria-current', 'true'\)/);
  assert.match(js, /removeAttribute\('aria-current'\)/);
  assert.match(js, /classList\.toggle\('dm-split-idle', currentView === 'dm-list-view'\)/);
});

test('sw.js cache is tbc-app-v67 (comms.css and comms.js are precached)', () => {
  const sw = read('sw.js');
  assert.match(sw, /CACHE_NAME = 'tbc-app-v67'/);
  assert.match(sw, /'\/comms\.css'/);
  assert.match(sw, /'\/comms\.js'/);
});

test('comms.css: desktop hides the thread back link visually (clip/1px), not with display:none, and shows it on keyboard focus', () => {
  const css = read('comms.css');
  const i = css.indexOf('@media (min-width: 900px)');
  const block = css.slice(i);
  const rule = block.match(/\.dm-split #dm-thread-back:not\(:focus-visible\) \{([^}]*)\}/);
  assert.ok(rule, 'visually-hidden rule for #dm-thread-back');
  assert.match(rule[1], /clip: rect\(0, 0, 0, 0\)/);
  assert.match(rule[1], /width: 1px/);
  assert.doesNotMatch(rule[1], /display:\s*none/);
  assert.doesNotMatch(block, /#dm-thread-back[^{]*\{[^}]*display:\s*none/);
  assert.doesNotMatch(css.slice(0, i), /#dm-thread-back/);
  assert.match(read('messages.html'), /<button type="button" class="back-link" id="dm-thread-back">/);
  assert.doesNotMatch(read('messages.html'), /id="dm-thread-back"[^>]*(aria-hidden|tabindex="-1")/);
});

test('sw.js cache is tbc-app-v67 after the DM new-thread race fix', () => {
  assert.match(read('sw.js'), /CACHE_NAME = 'tbc-app-v67'/);
});
