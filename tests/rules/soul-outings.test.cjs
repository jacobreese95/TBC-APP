// Rules checks for soul winning outings and outing chat. Emulator only. LOADTEST ids.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where,
  serverTimestamp, Timestamp,
} = require('firebase/firestore');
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

const OUTING = 'LOADTEST-outing-1';

function outingDoc(extra) {
  return Object.assign({
    territoryIds: ['LOADTEST-area-1'],
    title: 'LOADTEST Saturday outing',
    startAt: Timestamp.fromMillis(Date.now() + 86400000),
    meetingPoint: { label: 'LOADTEST church lot', lat: 37.6872, lng: -97.3301 },
    leaderUids: ['swlead'],
    memberUids: ['assigned'],
    createdByUid: 'swlead',
    createdAt: serverTimestamp(),
    status: 'planned',
    updatedAt: serverTimestamp(),
  }, extra || {});
}

function messageDoc(extra) {
  return Object.assign({
    senderId: 'assigned',
    senderName: 'LOADTEST Assigned',
    text: 'LOADTEST meet at the lot',
    clientId: 'LOADTEST-client-1',
    createdAt: serverTimestamp(),
  }, extra || {});
}

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/admin'), { approved: true, role: 'admin' });
    await setDoc(doc(db, 'users/swlead'), { approved: true, role: 'leader', leaderOf: ['Soul Winning'] });
    await setDoc(doc(db, 'users/assigned'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/outsider'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'soulWinningTerritories/LOADTEST-area-1'), {
      name: 'LOADTEST Area', assignedUids: ['assigned'],
    });
    await setDoc(doc(db, 'soulWinningOutings/' + OUTING), {
      territoryIds: ['LOADTEST-area-1'],
      title: 'LOADTEST seed outing',
      startAt: Timestamp.fromMillis(4000),
      meetingPoint: { label: 'LOADTEST lot', lat: 37.6872, lng: -97.3301 },
      leaderUids: ['swlead'],
      memberUids: ['assigned'],
      createdByUid: 'swlead',
      createdAt: Timestamp.fromMillis(3000),
      status: 'planned',
      updatedAt: Timestamp.fromMillis(3000),
    });
    await setDoc(doc(db, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-1'), {
      senderId: 'assigned', senderName: 'LOADTEST Assigned', text: 'LOADTEST hello',
      clientId: 'LOADTEST-msg-1', createdAt: Timestamp.fromMillis(3500),
    });
    await setDoc(doc(db, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-lead'), {
      senderId: 'swlead', senderName: 'LOADTEST Lead', text: 'LOADTEST leader note',
      clientId: 'LOADTEST-msg-lead', createdAt: Timestamp.fromMillis(3600),
    });
  });
}

async function main() {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc-qa',
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host, port },
  });
  await seed();

  const lead = dbOf('swlead');
  const assigned = dbOf('assigned');
  const outsider = dbOf('outsider');
  const admin = dbOf('admin');

  await t('member can read outing they are in', () => allow(getDoc(doc(assigned, 'soulWinningOutings/' + OUTING))));
  await t('leader can read outing', () => allow(getDoc(doc(lead, 'soulWinningOutings/' + OUTING))));
  await t('non-member read denied', () => deny(getDoc(doc(outsider, 'soulWinningOutings/' + OUTING))));
  await t('member list outings by memberUids', async () => {
    const snap = await allow(getDocs(query(collection(assigned, 'soulWinningOutings'), where('memberUids', 'array-contains', 'assigned'))));
    if (snap.size < 1) throw new Error('expected outings');
  });
  await t('non-member list denied', () => deny(getDocs(query(collection(outsider, 'soulWinningOutings'), where('memberUids', 'array-contains', 'assigned')))));
  await t('manager can list outings', () => allow(getDocs(collection(lead, 'soulWinningOutings'))));
  await t('leader can create outing', () => allow(setDoc(doc(lead, 'soulWinningOutings/LOADTEST-outing-2'), outingDoc())));
  await t('member cannot create outing', () => deny(setDoc(doc(assigned, 'soulWinningOutings/LOADTEST-outing-member'), outingDoc({
    createdByUid: 'assigned', leaderUids: ['assigned'],
  }))));
  await t('outing createdAt must be server time', () => deny(setDoc(doc(lead, 'soulWinningOutings/LOADTEST-outing-time'), outingDoc({
    createdAt: Timestamp.fromDate(new Date('2099-01-01')),
  }))));
  await t('outing with five territories denied', () => deny(setDoc(doc(lead, 'soulWinningOutings/LOADTEST-outing-five'), outingDoc({
    territoryIds: ['a', 'b', 'c', 'd', 'e'],
  }))));
  await t('outing bad status denied', () => deny(setDoc(doc(lead, 'soulWinningOutings/LOADTEST-outing-status'), outingDoc({ status: 'paused' }))));
  await t('outing meeting point out of range denied', () => deny(setDoc(doc(lead, 'soulWinningOutings/LOADTEST-outing-lat'), outingDoc({
    meetingPoint: { label: 'LOADTEST', lat: 999, lng: -97.3 },
  }))));
  await t('leader can update outing membership', () => allow(updateDoc(doc(lead, 'soulWinningOutings/' + OUTING), {
    memberUids: ['assigned', 'LOADTEST-extra'], updatedAt: serverTimestamp(),
  })));
  await t('non-leader cannot edit membership', () => deny(updateDoc(doc(assigned, 'soulWinningOutings/' + OUTING), {
    memberUids: ['assigned', 'outsider'], updatedAt: serverTimestamp(),
  })));
  await t('leader cannot change outing creator', () => deny(updateDoc(doc(lead, 'soulWinningOutings/' + OUTING), {
    createdByUid: 'admin', updatedAt: serverTimestamp(),
  })));

  await t('member can read outing messages', () => allow(getDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-1'))));
  await t('member can list outing messages', async () => {
    const snap = await allow(getDocs(collection(assigned, 'soulWinningChats/' + OUTING + '/messages')));
    if (snap.size < 1) throw new Error('expected messages');
  });
  await t('non-member message read denied', () => deny(getDoc(doc(outsider, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-1'))));
  await t('member can send outing message', () => allow(setDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-2'), messageDoc())));
  await t('non-member write denied', () => deny(setDoc(doc(outsider, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-out'), messageDoc({
    senderId: 'outsider', senderName: 'LOADTEST Out',
  }))));
  await t('forged sender denied', () => deny(setDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-forge'), messageDoc({
    senderId: 'swlead',
  }))));
  await t('oversize message denied', () => deny(setDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-big'), messageDoc({
    text: 'x'.repeat(4001),
  }))));
  await t('empty message denied', () => deny(setDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-empty'), messageDoc({ text: '' }))));
  await t('message createdAt must be server time', () => deny(setDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-time'), messageDoc({
    createdAt: Timestamp.fromDate(new Date('2099-01-01')),
  }))));
  await t('message cannot be edited', () => deny(updateDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-1'), { text: 'changed' })));
  await t('sender can unsend own message', () => allow(deleteDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-1'))));
  await t('member cannot unsend someone else message', () => deny(deleteDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/messages/LOADTEST-msg-lead'))));
  await t('message on missing outing denied', () => deny(setDoc(doc(assigned, 'soulWinningChats/LOADTEST-missing/messages/LOADTEST-msg-missing'), messageDoc())));
  await t('member can mark outing chat read', () => allow(setDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/reads/assigned'), {
    uid: 'assigned', readAt: serverTimestamp(),
  })));
  await t('member cannot mark another reader', () => deny(setDoc(doc(assigned, 'soulWinningChats/' + OUTING + '/reads/outsider'), {
    uid: 'outsider', readAt: serverTimestamp(),
  })));
  await t('admin can read outing', () => allow(getDoc(doc(admin, 'soulWinningOutings/' + OUTING))));

  const failed = results.filter((x) => !x).length;
  console.log('soul-outings rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  await env.cleanup();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
