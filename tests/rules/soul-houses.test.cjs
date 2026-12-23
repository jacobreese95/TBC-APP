// Rules checks for soulWinningHouses and visits. Emulator only, project demo-tbc-qa.
// LOADTEST-prefixed fixture ids. Existing soul winning collections are not modified.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, addDoc, Timestamp } = require('firebase/firestore');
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

const HOUSE = 'LOADTEST-house-1';
const houseDoc = (extra) => Object.assign({
  address: 'LOADTEST 100 Main St',
  normalizedAddress: 'loadtest 100 main st',
  addressKey: HOUSE,
  lat: 37.6872,
  lng: -97.3301,
  buildingId: null,
  territoryIds: ['LOADTEST-area-1'],
  prayerRequest: false,
  lastVisitAt: null,
  lastOutcome: null,
  lastVisitorNames: [],
  summaryBullets: ['No visits yet', 'Log the first visit below'],
  visitCount: 0,
  legacyLeadIds: [],
  createdByUid: 'assigned',
  createdAt: Timestamp.fromMillis(1000),
  updatedAt: Timestamp.fromMillis(1000),
}, extra || {});

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/admin'), { approved: true, role: 'admin' });
    await setDoc(doc(db, 'users/swlead'), { approved: true, role: 'leader', leaderOf: ['Soul Winning'] });
    await setDoc(doc(db, 'users/assigned'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/outsider'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/pending'), { approved: false, role: 'member' });
    await setDoc(doc(db, 'soulWinningTerritories/LOADTEST-area-1'), {
      name: 'LOADTEST Area',
      assignedUids: ['assigned'],
      assignedPeople: [{ uid: 'assigned', name: 'LOADTEST Assigned', responseStatus: 'accepted' }],
      points: [{ lat: 37.69, lng: -97.33 }],
    });
    await setDoc(doc(db, 'soulWinningHouses/' + HOUSE), houseDoc());
    await setDoc(doc(db, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'), {
      outcome: 'left_flyer',
      notes: 'LOADTEST flyer',
      visitorUids: ['assigned'],
      visitorNames: ['LOADTEST Assigned'],
      outingId: null,
      createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(2000),
    });
  });
}

async function main() {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc-qa',
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host, port },
  });
  await seed();

  const admin = dbOf('admin');
  const lead = dbOf('swlead');
  const assigned = dbOf('assigned');
  const outsider = dbOf('outsider');
  const pending = dbOf('pending');
  const anon = dbOf(null);

  await t('anon cannot read house', () => deny(getDoc(doc(anon, 'soulWinningHouses/' + HOUSE))));
  await t('pending cannot read house', () => deny(getDoc(doc(pending, 'soulWinningHouses/' + HOUSE))));
  await t('non-assigned member denied house read', () => deny(getDoc(doc(outsider, 'soulWinningHouses/' + HOUSE))));
  await t('assigned member can read house', () => allow(getDoc(doc(assigned, 'soulWinningHouses/' + HOUSE))));
  await t('soul winning manager can read house', () => allow(getDoc(doc(lead, 'soulWinningHouses/' + HOUSE))));
  await t('admin can read house', () => allow(getDoc(doc(admin, 'soulWinningHouses/' + HOUSE))));

  await t('non-assigned member denied house create', () => deny(setDoc(doc(outsider, 'soulWinningHouses/LOADTEST-house-out'), houseDoc({ createdByUid: 'outsider', addressKey: 'LOADTEST-house-out' }))));
  await t('assigned member can create house in their area', () => allow(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-2'), houseDoc({ createdByUid: 'assigned', addressKey: 'LOADTEST-house-2' }))));
  await t('assigned member cannot create house with extra field', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-x'), houseDoc({ createdByUid: 'assigned', addressKey: 'LOADTEST-house-x', hacker: true }))));

  await t('assigned member can update visit summary fields', () => allow(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
    lastOutcome: 'talked_good', visitCount: 2, summaryBullets: ['Talked', 'LOADTEST note'], lastVisitorNames: ['LOADTEST Assigned'],
  })));
  await t('non-assigned member denied house update', () => deny(updateDoc(doc(outsider, 'soulWinningHouses/' + HOUSE), { visitCount: 9 })));
  await t('assigned member cannot change addressKey', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), { addressKey: 'hijack' })));

  await t('non-assigned member denied visit read', () => deny(getDoc(doc(outsider, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));
  await t('assigned member can read visit', () => allow(getDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));
  await t('assigned member can create visit', () => allow(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-2'), {
    outcome: 'no_contact', notes: 'LOADTEST none', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'assigned', createdAt: Timestamp.now(),
  })));
  await t('assigned member cannot create visit with bad outcome', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-bad'), {
    outcome: 'saved', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'assigned', createdAt: Timestamp.now(),
  })));
  await t('assigned member cannot create visit as someone else', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-spoof'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'outsider', createdAt: Timestamp.now(),
  })));
  await t('non-assigned member denied visit create', () => deny(setDoc(doc(outsider, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-out'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['outsider'], visitorNames: ['LOADTEST Out'], outingId: null, createdByUid: 'outsider', createdAt: Timestamp.now(),
  })));
  await t('assigned member cannot update a visit', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'), { notes: 'changed' })));
  await t('manager cannot update a visit', () => deny(updateDoc(doc(lead, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'), { notes: 'changed' })));
  await t('admin can update a visit', () => allow(updateDoc(doc(admin, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'), { notes: 'LOADTEST admin edit' })));
  await t('assigned member cannot delete a visit', () => deny(deleteDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));
  await t('admin can delete a visit', () => allow(deleteDoc(doc(admin, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));

  await t('existing leads rules unchanged: approved member can read leads', () => allow(getDoc(doc(assigned, 'soulWinningLeads/none'))));

  const failed = results.filter((x) => !x).length;
  console.log('soul-houses rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  await env.cleanup();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
