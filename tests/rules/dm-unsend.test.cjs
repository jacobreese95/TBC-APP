// Rules checks for DM "unsend" (feat/dm-unsend). Emulator only, project demo-tbc-qa (never live).
// Runs as part of `npm run test:rules` (scripts/test-rules.mjs), which starts the emulator and sets
// FIRESTORE_EMULATOR_HOST / FIRESTORE_RULES_PATH, so RULES_EMULATOR_PORT and --config are honored.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, setDoc, updateDoc, deleteDoc, Timestamp } = require('firebase/firestore');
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
const MSG = (id) => 'conversations/' + CID + '/messages/' + id;

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/alice'), { approved: true, role: 'leader', leaderOf: ['Music Ministry'] });
    await setDoc(doc(db, 'users/bob'), { approved: true, role: 'leader', leaderOf: ['Nursery'] });
    await setDoc(doc(db, 'users/carol'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/admin'), { approved: true, role: 'admin' });
    await setDoc(doc(db, 'conversations/' + CID), { participants: ['alice', 'bob'], lastMessage: 'LOADTEST second', lastSenderId: 'alice' });
    await setDoc(doc(db, MSG('a1')), { senderId: 'alice', senderName: 'alice', text: 'LOADTEST first', clientId: 'a1', createdAt: Timestamp.fromMillis(1000) });
    await setDoc(doc(db, MSG('b1')), { senderId: 'bob', senderName: 'bob', text: 'LOADTEST reply', clientId: 'b1', createdAt: Timestamp.fromMillis(2000) });
    await setDoc(doc(db, MSG('a2')), { senderId: 'alice', senderName: 'alice', text: 'LOADTEST second', clientId: 'a2', createdAt: Timestamp.fromMillis(3000) });
  });
}

(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc-qa-dmunsend',
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host, port },
  });
  const alice = dbOf('alice'), bob = dbOf('bob'), carol = dbOf('carol'), admin = dbOf('admin'), anon = dbOf(null);

  await seed();
  await t('sender deletes own DM message', () => allow(deleteDoc(doc(alice, MSG('a1')))));
  await seed();
  await t('sender deletes own newest DM message', () => allow(deleteDoc(doc(alice, MSG('a2')))));
  await seed();
  await t("recipient cannot delete the other person's DM message", () => deny(deleteDoc(doc(bob, MSG('a2')))));
  await seed();
  await t('non-participant cannot delete a DM message', () => deny(deleteDoc(doc(carol, MSG('a2')))));
  await seed();
  await t('signed-out user cannot delete a DM message', () => deny(deleteDoc(doc(anon, MSG('a2')))));
  await seed();
  await t('admin can delete a DM message', () => allow(deleteDoc(doc(admin, MSG('b1')))));
  await seed();
  await t('messages cannot be edited (sender update denied)', () => deny(updateDoc(doc(alice, MSG('a2')), { text: 'edited' })));

  await seed();
  await t('participant moves conversation preview back to previous message', () => allow(updateDoc(doc(alice, 'conversations/' + CID), {
    lastMessage: 'LOADTEST reply', lastSenderId: 'bob', lastMessageAt: Timestamp.fromMillis(2000),
  })));
  await seed();
  await t('other participant may also update the preview', () => allow(updateDoc(doc(bob, 'conversations/' + CID), {
    lastMessage: 'LOADTEST reply', lastSenderId: 'bob', lastMessageAt: Timestamp.fromMillis(2000),
  })));
  await seed();
  await t('participant clears the preview when no messages remain', () => allow(updateDoc(doc(alice, 'conversations/' + CID), {
    lastMessage: '', lastSenderId: '', lastMessageAt: null,
  })));
  await seed();
  await t('non-participant cannot update the conversation preview', () => deny(updateDoc(doc(carol, 'conversations/' + CID), { lastMessage: 'x' })));
  await seed();
  await t('preview longer than 200 chars is denied', () => deny(updateDoc(doc(alice, 'conversations/' + CID), { lastMessage: 'x'.repeat(201) })));

  await env.cleanup();
  const failed = results.filter((r) => !r).length;
  console.log('dm-unsend rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
