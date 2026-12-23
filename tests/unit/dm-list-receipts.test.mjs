// DM conversation list read receipts (ux/dm-read-receipt-status): static checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('messages-app.js shows Seen/Delivered for my latest message using the other participant reads', () => {
  const js = read('messages-app.js');
  assert.match(js, /function receiptFor\(c\)/);
  assert.match(js, /if \(!c\.last \|\| c\.last\.senderId !== myUid\) return '';/);
  assert.match(js, /if \(c\.last\.pending \|\| !c\.last\.ms\) return '';/);
  assert.match(js, /otherReadAt\[c\.cid\] >= c\.last\.ms \? 'Seen' : 'Delivered'/);
  assert.match(js, /C\.listenDMReads\(cid, \[myUid, other\]/);
  assert.match(js, /syncReceiptListeners\(convs\);/);
});

test('receipt listeners are removed when the latest message is no longer mine', () => {
  const js = read('messages-app.js');
  assert.match(js, /if \(!want\[cid\]\) \{[\s\S]*?delete receiptSubs\[cid\];/);
});

test('comms.css styles the list receipt', () => {
  const css = read('comms.css');
  assert.match(css, /\.dm-conv-receipt \{/);
  assert.match(css, /\.dm-conv-receipt\.is-seen \{/);
});

test('sw.js cache is tbc-app-v74 (comms.css is precached)', () => {
  const sw = read('sw.js');
  assert.match(sw, /CACHE_NAME = 'tbc-app-v74'/);
  assert.match(sw, /'\/comms\.css'/);
});
