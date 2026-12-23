// Group chat read receipt only under my latest message (ux/group-chat-seen-latest): static checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP');
const js = fs.readFileSync(path.join(root, 'chat-room-app.js'), 'utf8');

test('chat-room-app.js renders the receipt only for my latest saved message', () => {
  assert.match(js, /let lastMineIdx = -1;/);
  assert.match(js, /m\.uid === currentUser\.uid && m\.createdAt && m\.createdAt\.toMillis\) lastMineIdx = i;/);
  assert.match(js, /if \(i === lastMineIdx\) html \+= chatSeenLabel\(m\);/);
  assert.doesNotMatch(js, /^\s*html \+= chatSeenLabel\(m\);/m);
});

test('chatSeenLabel still says Seen by N or Sent for my own messages', () => {
  assert.match(js, /Seen by ' \+ n/);
  assert.match(js, /chat-seen">Sent/);
});
