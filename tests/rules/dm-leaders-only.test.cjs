// Rules checks for leaders/admins-only direct messages (Dec 23). Emulator only, project
// demo-tbc-qa-dmleaders (never live).
//   "leader" = approved user whose leaderOf lists at least one group; admins via isAdmin().
//   Members and pending users cannot read, list, create or write DM conversations, messages or
//   read markers, even in conversations they are a participant of. Existing DM data is kept.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, orderBy, serverTimestamp } =
  require('firebase/firestore');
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
const dbOf = (uid, claims) => (uid ? env.authenticatedContext(uid, claims).firestore() : env.unauthenticatedContext().firestore());
const cidOf = (a, b) => [a, b].sort().join('__');

const U = {
  admin:    { approved: true,  role: 'admin',  leaderOf: [] },
  lead1:    { approved: true,  role: 'leader', leaderOf: ['Music Ministry'] },
  lead2:    { approved: true,  role: 'leader', leaderOf: ['Nursery'] },
  leadnone: { approved: true,  role: 'leader', leaderOf: [] },          // role says leader but leads no group
  susplead: { approved: false, role: 'leader', leaderOf: ['Media'] },   // leader who is not approved
  mem1:     { approved: true,  role: 'member', leaderOf: [] },
  mem2:     { approved: true,  role: 'member', leaderOf: [] },
  pend1:    { approved: false, role: 'member', leaderOf: [] },
};

// Existing conversations (seeded with rules disabled), including old member-to-member DMs.
const PAIRS = [['lead1', 'lead2'], ['admin', 'lead1'], ['lead1', 'mem1'], ['mem1', 'mem2'], ['pend1', 'lead1']];

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [id, d] of Object.entries(U)) await setDoc(doc(db, 'users', id), { name: id, email: id + '@example.invalid', ministries: [], ...d });
    for (const [a, b] of PAIRS) {
      const c = cidOf(a, b);
      await setDoc(doc(db, 'conversations/' + c), { participants: [a, b].sort(), lastMessage: 'LOADTEST hi', lastSenderId: b });
      await setDoc(doc(db, 'conversations/' + c + '/messages/m1'), { senderId: a, senderName: a, text: 'LOADTEST hi', clientId: 'm1' });
      await setDoc(doc(db, 'conversations/' + c + '/reads/' + a), { uid: a, lastReadAt: new Date() });
      await setDoc(doc(db, 'messages/legacy_' + c), { kind: 'dm', cid: c, participants: [a, b].sort(), senderId: a, recipientId: b, senderName: a, text: 'LOADTEST legacy', clientId: 'legacy_' + c });
    }
  });
}

const convCreate = (from, to) => ({
  participants: [from, to].sort(), updatedAt: serverTimestamp(), lastMessage: 'LOADTEST first',
  lastSenderId: from, lastMessageAt: serverTimestamp(),
});
const dmMsg = (from) => ({ senderId: from, senderName: from, text: 'LOADTEST msg', clientId: 'x' + Math.random().toString(36).slice(2), createdAt: serverTimestamp() });
const legacyMsg = (from, to) => ({ kind: 'dm', cid: cidOf(from, to), participants: [from, to].sort(), senderId: from, recipientId: to, senderName: from, text: 'LOADTEST legacy', clientId: 'l', createdAt: serverTimestamp() });

(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc-qa-dmleaders',
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host, port },
  });
  const admin = dbOf('admin'), lead1 = dbOf('lead1'), lead2 = dbOf('lead2'), leadnone = dbOf('leadnone'),
    susplead = dbOf('susplead'), mem1 = dbOf('mem1'), mem2 = dbOf('mem2'), pend1 = dbOf('pend1');
  await seed();

  console.log('\n== leaders and admins can still DM each other');
  await t('leader -> leader: create conversation', () => allow(setDoc(doc(lead1, 'conversations/' + cidOf('lead1', 'lead2')), convCreate('lead1', 'lead2'), { merge: true })));
  await t('leader -> leader: list own conversations', () => allow(getDocs(query(collection(lead2, 'conversations'), where('participants', 'array-contains', 'lead2')))));
  await t('leader -> leader: get conversation', () => allow(getDoc(doc(lead2, 'conversations/' + cidOf('lead1', 'lead2')))));
  await t('leader -> leader: read messages', () => allow(getDocs(query(collection(lead2, 'conversations/' + cidOf('lead1', 'lead2') + '/messages'), orderBy('createdAt')))));
  await t('leader -> leader: send message', () => allow(setDoc(doc(lead2, 'conversations/' + cidOf('lead1', 'lead2') + '/messages/ll1'), dmMsg('lead2'))));
  await t('leader -> leader: update preview', () => allow(updateDoc(doc(lead2, 'conversations/' + cidOf('lead1', 'lead2')), { lastMessage: 'LOADTEST again', lastSenderId: 'lead2', lastMessageAt: serverTimestamp() })));
  await t('leader -> leader: write own read marker', () => allow(setDoc(doc(lead2, 'conversations/' + cidOf('lead1', 'lead2') + '/reads/lead2'), { uid: 'lead2', lastReadAt: serverTimestamp() }, { merge: true })));
  await t('leader -> leader: read read markers', () => allow(getDocs(collection(lead1, 'conversations/' + cidOf('lead1', 'lead2') + '/reads'))));
  await t('leader -> leader: delete own message (unsend)', () => allow(deleteDoc(doc(lead2, 'conversations/' + cidOf('lead1', 'lead2') + '/messages/ll1'))));
  await t('admin -> leader: create conversation', () => allow(setDoc(doc(admin, 'conversations/' + cidOf('admin', 'lead1')), convCreate('admin', 'lead1'), { merge: true })));
  await t('admin -> leader: send message', () => allow(setDoc(doc(admin, 'conversations/' + cidOf('admin', 'lead1') + '/messages/al1'), dmMsg('admin'))));
  await t('leader -> admin: create conversation', () => allow(setDoc(doc(lead2, 'conversations/' + cidOf('admin', 'lead2')), convCreate('lead2', 'admin'), { merge: true })));
  await t('leader -> admin: send message', () => allow(setDoc(doc(lead2, 'conversations/' + cidOf('admin', 'lead2') + '/messages/la1'), dmMsg('lead2'))));
  await t('leader -> leader: legacy top-level DM create', () => allow(setDoc(doc(lead1, 'messages/legacy_new_ll'), legacyMsg('lead1', 'lead2'))));

  console.log('\n== a leader cannot DM a member, and role=leader without leaderOf is not a leader');
  await t('leader -> member: create conversation denied', () => deny(setDoc(doc(lead1, 'conversations/' + cidOf('lead1', 'mem2')), convCreate('lead1', 'mem2'), { merge: true })));
  await t('admin -> member: create conversation denied', () => deny(setDoc(doc(admin, 'conversations/' + cidOf('admin', 'mem2')), convCreate('admin', 'mem2'), { merge: true })));
  await t('leader -> member (existing conv): send message denied', () => deny(setDoc(doc(lead1, 'conversations/' + cidOf('lead1', 'mem1') + '/messages/lm1'), dmMsg('lead1'))));
  await t('leader -> member: legacy top-level DM create denied', () => deny(setDoc(doc(lead1, 'messages/legacy_new_lm'), legacyMsg('lead1', 'mem2'))));
  await t('leader -> pending: create conversation denied', () => deny(setDoc(doc(lead1, 'conversations/' + cidOf('lead1', 'pend1')), convCreate('lead1', 'pend1'), { merge: true })));
  await t('role=leader with empty leaderOf -> leader: create conversation denied', () => deny(setDoc(doc(leadnone, 'conversations/' + cidOf('leadnone', 'lead1')), convCreate('leadnone', 'lead1'), { merge: true })));
  await t('leader -> role=leader with empty leaderOf: create conversation denied', () => deny(setDoc(doc(lead1, 'conversations/' + cidOf('leadnone', 'lead1')), convCreate('lead1', 'leadnone'), { merge: true })));
  await t('unapproved leader -> leader: create conversation denied', () => deny(setDoc(doc(susplead, 'conversations/' + cidOf('susplead', 'lead1')), convCreate('susplead', 'lead1'), { merge: true })));

  console.log('\n== members (and pending users) are denied on their own existing DM conversations');
  const deniedCases = [
    ['member', mem1, 'mem1', cidOf('mem1', 'mem2')],
    ['member', mem1, 'mem1', cidOf('lead1', 'mem1')],
    ['pending', pend1, 'pend1', cidOf('lead1', 'pend1')],
  ];
  for (const [label, db, uid, c] of deniedCases) {
    const tag = label + ' (' + uid + ' in ' + c + ')';
    await t(tag + ': get conversation denied', () => deny(getDoc(doc(db, 'conversations/' + c))));
    await t(tag + ': list own conversations denied', () => deny(getDocs(query(collection(db, 'conversations'), where('participants', 'array-contains', uid)))));
    await t(tag + ': update conversation preview denied', () => deny(updateDoc(doc(db, 'conversations/' + c), { lastMessage: 'x' })));
    await t(tag + ': list messages denied', () => deny(getDocs(collection(db, 'conversations/' + c + '/messages'))));
    await t(tag + ': get a message denied', () => deny(getDoc(doc(db, 'conversations/' + c + '/messages/m1'))));
    await t(tag + ': send message denied', () => deny(setDoc(doc(db, 'conversations/' + c + '/messages/mm1'), dmMsg(uid))));
    await t(tag + ': delete own message denied', () => deny(deleteDoc(doc(db, 'conversations/' + c + '/messages/m1'))));
    await t(tag + ': list read markers denied', () => deny(getDocs(collection(db, 'conversations/' + c + '/reads'))));
    await t(tag + ': read own read marker denied', () => deny(getDoc(doc(db, 'conversations/' + c + '/reads/' + uid))));
    await t(tag + ': write own read marker denied', () => deny(setDoc(doc(db, 'conversations/' + c + '/reads/' + uid), { uid, lastReadAt: serverTimestamp() }, { merge: true })));
    await t(tag + ': legacy top-level DM get denied', () => deny(getDoc(doc(db, 'messages/legacy_' + c))));
  }
  await t('member: create conversation with member denied', () => deny(setDoc(doc(mem1, 'conversations/' + cidOf('mem1', 'mem2') + '_x'), convCreate('mem1', 'mem2'), { merge: true })));
  await t('member -> leader: create conversation denied', () => deny(setDoc(doc(mem2, 'conversations/' + cidOf('mem2', 'lead2')), convCreate('mem2', 'lead2'), { merge: true })));
  await t('member -> admin: create conversation denied', () => deny(setDoc(doc(mem2, 'conversations/' + cidOf('mem2', 'admin')), convCreate('mem2', 'admin'), { merge: true })));
  await t('member -> leader: legacy top-level DM create denied', () => deny(setDoc(doc(mem2, 'messages/legacy_new_ml'), legacyMsg('mem2', 'lead2'))));
  await t('pending -> leader: create conversation denied', () => deny(setDoc(doc(pend1, 'conversations/' + cidOf('pend1', 'lead2')), convCreate('pend1', 'lead2'), { merge: true })));
  await t('member cannot list all conversations', () => deny(getDocs(collection(mem1, 'conversations'))));

  console.log('\n== group chat is unchanged for members');
  await t('member can still read Whole Church chat', () => allow(getDocs(collection(mem1, 'chats/Whole Church/messages'))));
  await t('member can still post in Whole Church chat', () => allow(setDoc(doc(mem1, 'chats/Whole Church/messages/gc1'), { text: 'LOADTEST group', uid: 'mem1', name: 'mem1', isPrayer: false, createdAt: serverTimestamp() })));

  await env.cleanup();
  const failed = results.filter((r) => !r).length;
  console.log('dm-leaders-only rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
