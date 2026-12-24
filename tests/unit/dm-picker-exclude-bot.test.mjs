import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const comms = fs.readFileSync(new URL('../../TBC-APP/comms.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../../TBC-APP/messages-app.js', import.meta.url), 'utf8');
test('comms.js has NON_PERSON_UIDS with the Soul Map Research Bot uid', () => {
  assert.match(comms, /var NON_PERSON_UIDS = \['qyV4VdYfi7YeZCttirdxrLEMFNr1'\]/);
  assert.match(comms, /canReceiveDM: canReceiveDM/);
});
test('DM picker filters recipients with canReceiveDM (leaders/admins, people only)', () => {
  assert.match(app, /C\.canReceiveDM\(p\)/);
});
test('sw.js cache is tbc-app-v76 (comms.js is precached)', () => {
  assert.match(fs.readFileSync(new URL('../../TBC-APP/sw.js', import.meta.url), 'utf8'), /CACHE_NAME = 'tbc-app-v76'/);
});
