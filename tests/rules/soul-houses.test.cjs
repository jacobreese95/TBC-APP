// Rules checks for soulWinningHouses and visits. Emulator only, project demo-tbc-qa.
// LOADTEST-prefixed fixture ids. Existing soul winning collections are not modified.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where,
  serverTimestamp, Timestamp, writeBatch,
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

const HOUSE = 'LOADTEST-house-1';
const houseDoc = (extra) => Object.assign({
  address: 'LOADTEST 100 Main St',
  normalizedAddress: 'loadtest 100 main st',
  addressKey: HOUSE,
  lat: 37.6872,
  lng: -97.3301,
  buildingId: null,
  territoryIds: ['LOADTEST-area-1'],
  assignedUids: ['assigned'],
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

function newHouse(id, extra) {
  return houseDoc(Object.assign({
    addressKey: id,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, extra || {}));
}

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/admin'), { approved: true, role: 'admin' });
    await setDoc(doc(db, 'users/swlead'), { approved: true, role: 'leader', leaderOf: ['Soul Winning'] });
    await setDoc(doc(db, 'users/assigned'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/assigned2'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/outsider'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/pending'), { approved: false, role: 'member' });
    await setDoc(doc(db, 'soulWinningTerritories/LOADTEST-area-1'), {
      name: 'LOADTEST Area',
      assignedUids: ['assigned'],
      assignedPeople: [{ uid: 'assigned', name: 'LOADTEST Assigned', responseStatus: 'accepted' }],
      points: [{ lat: 37.69, lng: -97.33 }],
    });
    await setDoc(doc(db, 'soulWinningTerritories/LOADTEST-area-2'), {
      name: 'LOADTEST Area 2',
      assignedUids: ['assigned2'],
      assignedPeople: [{ uid: 'assigned2', name: 'LOADTEST Assigned 2', responseStatus: 'accepted' }],
      points: [{ lat: 37.68, lng: -97.32 }],
    });
    await setDoc(doc(db, 'soulWinningHouses/' + HOUSE), houseDoc());
    const legacy = houseDoc({ addressKey: 'LOADTEST-house-legacy' });
    delete legacy.assignedUids;
    await setDoc(doc(db, 'soulWinningHouses/LOADTEST-house-legacy'), legacy);
    await setDoc(doc(db, 'soulWinningHouses/LOADTEST-house-shared'), houseDoc({
      addressKey: 'LOADTEST-house-shared',
      territoryIds: ['LOADTEST-area-1', 'LOADTEST-area-2'],
      assignedUids: ['assigned', 'assigned2'],
    }));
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
  const assigned2 = dbOf('assigned2');
  const outsider = dbOf('outsider');
  const pending = dbOf('pending');
  const anon = dbOf(null);

  await t('anon cannot read house', () => deny(getDoc(doc(anon, 'soulWinningHouses/' + HOUSE))));
  await t('pending cannot read house', () => deny(getDoc(doc(pending, 'soulWinningHouses/' + HOUSE))));
  await t('non-assigned member denied house read', () => deny(getDoc(doc(outsider, 'soulWinningHouses/' + HOUSE))));
  await t('assigned member can read house', () => allow(getDoc(doc(assigned, 'soulWinningHouses/' + HOUSE))));
  await t('soul winning manager can read house', () => allow(getDoc(doc(lead, 'soulWinningHouses/' + HOUSE))));
  await t('admin can read house', () => allow(getDoc(doc(admin, 'soulWinningHouses/' + HOUSE))));
  await t('manager can read legacy house without assignedUids', () => allow(getDoc(doc(lead, 'soulWinningHouses/LOADTEST-house-legacy'))));
  await t('member cannot read legacy house without assignedUids', () => deny(getDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-legacy'))));

  await t('SM-1 member list query array-contains own uid', async () => {
    const snap = await allow(getDocs(query(collection(assigned, 'soulWinningHouses'), where('assignedUids', 'array-contains', 'assigned'))));
    if (snap.size < 1) throw new Error('expected assigned houses');
  });
  await t('SM-1 manager can list houses', async () => {
    const snap = await allow(getDocs(collection(lead, 'soulWinningHouses')));
    if (snap.size < 2) throw new Error('expected manager list');
  });
  await t('SM-1 member unfiltered list denied', () => deny(getDocs(collection(assigned, 'soulWinningHouses'))));
  await t('SM-1 outsider array-contains own uid does not see others houses', async () => {
    const snap = await allow(getDocs(query(collection(outsider, 'soulWinningHouses'), where('assignedUids', 'array-contains', 'outsider'))));
    if (snap.size !== 0) throw new Error('outsider should see no houses');
  });
  await t('SM-1 member cannot list by territoryIds', () => deny(getDocs(query(collection(assigned, 'soulWinningHouses'), where('territoryIds', 'array-contains', 'LOADTEST-area-1')))));

  await t('SM-2 member of either territory can read shared house', () => allow(getDoc(doc(assigned2, 'soulWinningHouses/LOADTEST-house-shared'))));
  await t('SM-2 shared house list works for second assignee', async () => {
    const snap = await allow(getDocs(query(collection(assigned2, 'soulWinningHouses'), where('assignedUids', 'array-contains', 'assigned2'))));
    if (!snap.docs.some((d) => d.id === 'LOADTEST-house-shared')) throw new Error('shared house missing');
  });

  await t('non-assigned member denied house create', () => deny(setDoc(doc(outsider, 'soulWinningHouses/LOADTEST-house-out'), newHouse('LOADTEST-house-out', { createdByUid: 'outsider', assignedUids: ['outsider'] }))));
  await t('assigned member can create house in their area', () => allow(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-2'), newHouse('LOADTEST-house-2', { createdByUid: 'assigned' }))));
  await t('assigned member cannot create house with extra field', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-x'), newHouse('LOADTEST-house-x', { createdByUid: 'assigned', hacker: true }))));
  await t('SM-3 member cannot create house in unassigned territory', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-other'), newHouse('LOADTEST-house-other', {
    createdByUid: 'assigned', territoryIds: ['LOADTEST-area-2'], assignedUids: ['assigned'],
  }))));
  await t('SM-3 member cannot create house spanning an unassigned territory', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-span'), newHouse('LOADTEST-house-span', {
    createdByUid: 'assigned', territoryIds: ['LOADTEST-area-1', 'LOADTEST-area-2'], assignedUids: ['assigned'],
  }))));

  await t('assigned member can update visit summary fields', () => allow(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
    lastOutcome: 'talked_good', visitCount: 2, summaryBullets: ['Talked', 'LOADTEST note'], lastVisitorNames: ['LOADTEST Assigned'], updatedAt: serverTimestamp(),
  })));
  await t('non-assigned member denied house update', () => deny(updateDoc(doc(outsider, 'soulWinningHouses/' + HOUSE), { visitCount: 9, updatedAt: serverTimestamp() })));
  await t('assigned member cannot change addressKey', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), { addressKey: 'hijack', updatedAt: serverTimestamp() })));
  await t('SM-3 member cannot change territoryIds', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), { territoryIds: ['LOADTEST-area-2'], updatedAt: serverTimestamp() })));
  await t('SM-3 member cannot change assignedUids', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), { assignedUids: ['assigned', 'outsider'], updatedAt: serverTimestamp() })));
  await t('SM-3 member cannot change address or coordinates', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), { address: 'LOADTEST hijack', lat: 1, lng: 1, updatedAt: serverTimestamp() })));
  await t('SM-5 member cannot change createdAt', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), { createdAt: serverTimestamp(), updatedAt: serverTimestamp() })));
  await t('SM-5 manager cannot change createdAt', () => deny(updateDoc(doc(lead, 'soulWinningHouses/' + HOUSE), { createdAt: serverTimestamp(), updatedAt: serverTimestamp() })));

  await t('SM-5 lat out of range denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-lat'), newHouse('LOADTEST-house-lat', { createdByUid: 'assigned', lat: 999 }))));
  await t('SM-5 lng out of range denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-lng'), newHouse('LOADTEST-house-lng', { createdByUid: 'assigned', lng: -999 }))));
  await t('SM-5 bogus lastOutcome denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-outc'), newHouse('LOADTEST-house-outc', { createdByUid: 'assigned', lastOutcome: 'bogus' }))));
  await t('SM-5 visitCount object denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-vc'), newHouse('LOADTEST-house-vc', { createdByUid: 'assigned', visitCount: { evil: true } }))));
  await t('SM-5 non-timestamp createdAt denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-ts'), newHouse('LOADTEST-house-ts', { createdByUid: 'assigned', createdAt: 'yesterday' }))));
  await t('SM-5 addressKey must equal house id', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-key'), newHouse('LOADTEST-other-key', { createdByUid: 'assigned' }))));
  await t('SM-5 empty addressKey denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-empty'), newHouse('', { createdByUid: 'assigned', addressKey: '' }))));

  await t('manager can backfill assignedUids on legacy house', () => allow(updateDoc(doc(lead, 'soulWinningHouses/LOADTEST-house-legacy'), {
    assignedUids: ['assigned'], updatedAt: serverTimestamp(),
  })));
  await t('assignment change resync updates house assignedUids', async () => {
    await allow(updateDoc(doc(lead, 'soulWinningTerritories/LOADTEST-area-1'), {
      assignedUids: ['assigned', 'assigned2'],
      assignedPeople: [
        { uid: 'assigned', name: 'LOADTEST Assigned', responseStatus: 'accepted' },
        { uid: 'assigned2', name: 'LOADTEST Assigned 2', responseStatus: 'pending' },
      ],
    }));
    const batch = writeBatch(lead);
    batch.update(doc(lead, 'soulWinningHouses/' + HOUSE), { assignedUids: ['assigned', 'assigned2'], updatedAt: serverTimestamp() });
    batch.update(doc(lead, 'soulWinningHouses/LOADTEST-house-shared'), { assignedUids: ['assigned', 'assigned2'], updatedAt: serverTimestamp() });
    await allow(batch.commit());
    await allow(getDoc(doc(assigned2, 'soulWinningHouses/' + HOUSE)));
  });
  await t('member cannot resync assignedUids after assignment change', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
    assignedUids: ['assigned'], updatedAt: serverTimestamp(),
  })));

  await t('non-assigned member denied visit read', () => deny(getDoc(doc(outsider, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));
  await t('assigned member can read visit', () => allow(getDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));
  await t('assigned member can create visit', () => allow(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-2'), {
    outcome: 'no_contact', notes: 'LOADTEST none', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'assigned', createdAt: serverTimestamp(),
  })));
  await t('assigned member cannot create visit with bad outcome', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-bad'), {
    outcome: 'saved', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'assigned', createdAt: serverTimestamp(),
  })));
  await t('assigned member cannot create visit as someone else', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-spoof'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'outsider', createdAt: serverTimestamp(),
  })));
  await t('SM-4 visit createdAt in the future denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-future'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'assigned', createdAt: Timestamp.fromDate(new Date('2099-01-01')),
  })));
  await t('SM-4 visit missing createdAt denied', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-notime'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'], outingId: null, createdByUid: 'assigned',
  })));
  await t('SM-6 manager cannot create visit on missing house', () => deny(setDoc(doc(lead, 'soulWinningHouses/LOADTEST-no-such-house/visits/LOADTEST-visit-orphan'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['swlead'], visitorNames: ['LOADTEST Lead'], outingId: null, createdByUid: 'swlead', createdAt: serverTimestamp(),
  })));
  await t('SM-7 visit visitorUids must include caller', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-visitor'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['outsider'], visitorNames: ['LOADTEST Out'], outingId: null, createdByUid: 'assigned', createdAt: serverTimestamp(),
  })));
  await t('non-assigned member denied visit create', () => deny(setDoc(doc(outsider, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-out'), {
    outcome: 'left_flyer', notes: '', visitorUids: ['outsider'], visitorNames: ['LOADTEST Out'], outingId: null, createdByUid: 'outsider', createdAt: serverTimestamp(),
  })));
  await t('assigned member cannot update a visit', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'), { notes: 'changed' })));
  await t('manager cannot update a visit', () => deny(updateDoc(doc(lead, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'), { notes: 'changed' })));
  await t('admin can update a visit', () => allow(updateDoc(doc(admin, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'), { notes: 'LOADTEST admin edit' })));
  await t('assigned member cannot delete a visit', () => deny(deleteDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));
  await t('admin can delete a visit', () => allow(deleteDoc(doc(admin, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-1'))));

  await t('SM-10 member cannot add an extra assigned uid', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-extra'), newHouse('LOADTEST-house-extra', {
    createdByUid: 'assigned', assignedUids: ['assigned', 'outsider'],
  }))));
  await t('SM-10 member cannot omit a co-assignee', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-omit'), newHouse('LOADTEST-house-omit', {
    createdByUid: 'assigned', assignedUids: [],
  }))));
  await t('SM-10 member cannot create a multi-territory house', () => deny(setDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-multi'), newHouse('LOADTEST-house-multi', {
    createdByUid: 'assigned', territoryIds: ['LOADTEST-area-1', 'LOADTEST-area-2'], assignedUids: ['assigned', 'assigned2'],
  }))));
  await t('SM-12 manager can create and read a 4-territory house', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const n of [3, 4, 5]) {
        await setDoc(doc(db, 'soulWinningTerritories/LOADTEST-area-' + n), { name: 'LOADTEST Area ' + n, assignedUids: ['assigned'] });
      }
    });
    const ids = ['LOADTEST-area-1', 'LOADTEST-area-3', 'LOADTEST-area-4', 'LOADTEST-area-5'];
    await allow(setDoc(doc(lead, 'soulWinningHouses/LOADTEST-house-four'), newHouse('LOADTEST-house-four', {
      createdByUid: 'swlead', territoryIds: ids, assignedUids: ['assigned'],
    })));
    await allow(getDoc(doc(assigned, 'soulWinningHouses/LOADTEST-house-four')));
    await allow(updateDoc(doc(lead, 'soulWinningHouses/LOADTEST-house-four'), { visitCount: 1, updatedAt: serverTimestamp() }));
  });
  await t('SM-12 five territoryIds rejected', () => deny(setDoc(doc(lead, 'soulWinningHouses/LOADTEST-house-five'), newHouse('LOADTEST-house-five', {
    createdByUid: 'swlead',
    territoryIds: ['LOADTEST-area-1', 'LOADTEST-area-2', 'LOADTEST-area-3', 'LOADTEST-area-4', 'LOADTEST-area-5'],
    assignedUids: ['assigned'],
  }))));

  await t('existing leads rules unchanged: approved member can read leads', () => allow(getDoc(doc(assigned, 'soulWinningLeads/none'))));
  await t('existing territory rules unchanged: manager can update assignedUids', () => allow(updateDoc(doc(lead, 'soulWinningTerritories/LOADTEST-area-2'), { assignedUids: ['assigned2'] })));

  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'soulWinningLeads/LOADTEST-old-lead'), {
      name: 'LOADTEST Old Lead',
      address: 'LOADTEST 9 Old St',
      status: 'new',
      createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(1000),
    });
    await setDoc(doc(db, 'soulWinningAssignments/LOADTEST-old-assignment'), {
      territoryId: 'LOADTEST-area-1',
      assignedToUid: 'assigned',
      assignedToName: 'LOADTEST Assigned',
      createdByUid: 'swlead',
      status: 'accepted',
    });
  });
  await t('old lead shape stays readable by its leader', () => allow(getDoc(doc(lead, 'soulWinningLeads/LOADTEST-old-lead'))));
  await t('old lead shape stays readable by a group member', () => allow(getDoc(doc(assigned, 'soulWinningLeads/LOADTEST-old-lead'))));
  await t('old territory shape stays readable by its leader', () => allow(getDoc(doc(lead, 'soulWinningTerritories/LOADTEST-area-1'))));
  await t('old territory shape stays readable by a group member', () => allow(getDoc(doc(assigned, 'soulWinningTerritories/LOADTEST-area-1'))));
  await t('old assignment shape stays readable by its leader', () => allow(getDoc(doc(lead, 'soulWinningAssignments/LOADTEST-old-assignment'))));
  await t('old assignment shape stays readable by the assigned member', () => allow(getDoc(doc(assigned, 'soulWinningAssignments/LOADTEST-old-assignment'))));
  await t('outsider cannot read the old assignment', () => deny(getDoc(doc(outsider, 'soulWinningAssignments/LOADTEST-old-assignment'))));

  const failed = results.filter((x) => !x).length;
  console.log('soul-houses rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  await env.cleanup();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
