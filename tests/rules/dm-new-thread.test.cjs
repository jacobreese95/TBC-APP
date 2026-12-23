// Rules checks for the DM new-thread fix (fix/dm-new-thread). Emulator only, project demo-tbc-qa
// (never live). Documents WHY the client must not read a conversation's messages/reads before the
// conversation doc exists, and that the "participants array-contains me" list query the client
// uses to watch for the doc is allowed and returns nothing until the doc exists.
// firestore.rules is NOT changed by this fix.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, getDocs, setDoc, collection, query, where, orderBy, serverTimestamp } = require('firebase/firestore');
const emulatorTarget = require('./emulator-target.cjs');

const rulesPath = process.env.FIRESTORE_RULES_PATH || path.resolve(__dirname, '../../firestore.rules');
const { host, port } = emulatorTarget.firestoreEmulatorTarget();

let env;
const results = [];
async function t(name, fn) {
  try { await fn(); results.push(true); console.log('PASS', name); }
  catch (e) { results.push(false); console.log('FAIL', name, '-', String(e && e.message || e).slice(0, 300)); }
}
const allow = (p) => assertSucceeds(p);
const deny = (p) => assertFails(p);
const dbOf = (uid) => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore());

const CID = 'alice__bob';
const mine = (db) => query(collection(db, 'conversations'), where('participants', 'array-contains', 'alice'));

async function seed(withConv) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/alice'), { approved: true, role: 'leader', leaderOf: ['Music Ministry'] });
    await setDoc(doc(db, 'users/bob'), { approved: true, role: 'leader', leaderOf: ['Nursery'] });
    if (withConv) {
      await setDoc(doc(db, 'conversations/' + CID), { participants: ['alice', 'bob'], lastMessage: 'LOADTEST hi', lastSenderId: 'bob' });
      await setDoc(doc(db, 'conversations/' + CID + '/messages/b1'), { senderId: 'bob', senderName: 'bob', text: 'LOADTEST hi', clientId: 'b1' });
    }
  });
}

(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc-qa-dmnewthread',
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host, port },
  });
  const alice = dbOf('alice');

  await seed(false);
  await t('missing conversation: get conversations/{cid} is denied', () => deny(getDoc(doc(alice, 'conversations/' + CID))));
  await seed(false);
  await t('missing conversation: listing messages is denied', () => deny(getDocs(query(collection(alice, 'conversations/' + CID + '/messages'), orderBy('createdAt')))));
  await seed(false);
  await t('missing conversation: listing reads is denied', () => deny(getDocs(collection(alice, 'conversations/' + CID + '/reads'))));
  await seed(false);
  await t('missing conversation: reading own reads/{uid} is denied', () => deny(getDoc(doc(alice, 'conversations/' + CID + '/reads/alice'))));
  await seed(false);
  await t('missing conversation: writing own reads/{uid} is denied', () => deny(setDoc(doc(alice, 'conversations/' + CID + '/reads/alice'), { uid: 'alice', lastReadAt: serverTimestamp() }, { merge: true })));
  await seed(false);
  await t('missing conversation: my conversations list query is allowed and empty', async () => {
    const s = await allow(getDocs(mine(alice)));
    if (s.size !== 0) throw new Error('expected 0 conversations, got ' + s.size);
  });
  await seed(true);
  await t('existing conversation: my conversations list query returns it', async () => {
    const s = await allow(getDocs(mine(alice)));
    if (s.size !== 1 || s.docs[0].id !== CID) throw new Error('expected the conversation in the list');
  });
  await seed(true);
  await t('existing conversation: listing messages is allowed', () => allow(getDocs(query(collection(alice, 'conversations/' + CID + '/messages'), orderBy('createdAt')))));
  await seed(true);
  await t('existing conversation: writing own reads/{uid} is allowed', () => allow(setDoc(doc(alice, 'conversations/' + CID + '/reads/alice'), { uid: 'alice', lastReadAt: serverTimestamp() }, { merge: true })));

  await env.cleanup();
  const failed = results.filter((r) => !r).length;
  console.log('dm-new-thread rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
