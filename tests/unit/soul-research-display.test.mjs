import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const display = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP/soul-research-display.js'));

test('source links keep only http and https URLs', () => {
  assert.equal(display.safeHttpUrl('https://example.com/listing').protocol, 'https:');
  assert.equal(display.safeHttpUrl('http://example.com/listing').protocol, 'http:');
  assert.equal(display.safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(display.safeHttpUrl('data:text/html,hi'), null);
  assert.equal(display.safeHttpUrl('mailto:leader@example.com'), null);
  assert.equal(display.safeHttpUrl('/relative/path'), null);
  assert.equal(display.safeHttpUrl('not a url'), null);

  const kept = display.httpSources([
    { url: 'https://example.com/a', title: 'Public listing' },
    { url: 'http://example.com/b', title: '' },
    { url: 'javascript:alert(1)', title: 'Bad' },
    { url: 'data:text/html,hi', title: 'Bad' },
    { url: 'mailto:leader@example.com', title: 'Bad' },
    { url: '/relative/path', title: 'Bad' },
  ]);
  assert.deepEqual(kept, [
    { href: 'https://example.com/a', label: 'Public listing' },
    { href: 'http://example.com/b', label: 'example.com' },
  ]);
});

test('expiry uses the Chicago calendar date', () => {
  assert.equal(display.expiryLabel('2027-01-22T18:00:00.000Z'), 'Expires Jan 22, 2027');
  assert.equal(display.expiryLabel('2027-01-22T05:30:00.000Z'), 'Expires Jan 21, 2027');
  assert.equal(display.expiryLabel('not-a-date'), '');
});

test('keep-state labels cover pending, kept, and none', () => {
  assert.equal(display.keepStateLabel({ keep_state: 'pending' }), 'Keep requested — waiting on area leader');
  assert.equal(
    display.keepStateLabel({ keep_state: 'kept', expires_at: '2027-01-22T18:00:00.000Z' }),
    'Kept by leader — expires Jan 22, 2027'
  );
  assert.equal(display.keepStateLabel({ keep_state: 'none' }), '');
  assert.equal(display.keepStateLabel({}), '');
});
