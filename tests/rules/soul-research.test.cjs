// Rules checks for the soul winning research request queue. Emulator only. LOADTEST ids.
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const {
  doc, getDoc, getDocs, setDoc, updateDoc, collection, serverTimestamp, Timestamp,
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

function requestDoc(extra) {
  return Object.assign({
    houseId: HOUSE,
    personMetId: null,
    territoryIds: ['LOADTEST-area-1'],
    requestedByUid: 'swlead',
    createdAt: serverTimestamp(),
    status: 'queued',
    note: 'LOADTEST request',
    updatedAt: serverTimestamp(),
  }, extra || {});
}

async function seed() {
  for (let i = 0; i < 4; i++) {
    try { await env.clearFirestore(); break; }
    catch (e) {
      if (i === 3) throw e;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/admin'), { approved: true, role: 'admin' });
    await setDoc(doc(db, 'users/swlead'), { approved: true, role: 'leader', leaderOf: ['Soul Winning'] });
    await setDoc(doc(db, 'users/assigned'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'soulWinningHouses/' + HOUSE), {
      address: 'LOADTEST 100 Main St', normalizedAddress: 'loadtest 100 main st', addressKey: HOUSE,
      lat: 37.6872, lng: -97.3301, territoryIds: ['LOADTEST-area-1'], assignedUids: ['assigned'],
      prayerRequest: false, visitCount: 0, createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(1000), updatedAt: Timestamp.fromMillis(1000),
    });
    await setDoc(doc(db, 'soulWinningPeopleMet/LOADTEST-person-adult'), {
      houseId: HOUSE, homeHouseId: HOUSE, territoryIds: ['LOADTEST-area-1'], assignedUids: ['assigned'],
      firstName: 'LOADTEST', lastName: 'Adult', approxAgeGroup: 'adult', createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(1500), updatedAt: Timestamp.fromMillis(1500),
    });
    await setDoc(doc(db, 'soulWinningPeopleMet/LOADTEST-person-teen'), {
      houseId: HOUSE, homeHouseId: HOUSE, territoryIds: ['LOADTEST-area-1'], assignedUids: ['assigned'],
      firstName: 'LOADTEST', lastName: 'Teen', approxAgeGroup: 'teen', createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(1500), updatedAt: Timestamp.fromMillis(1500),
    });
    await setDoc(doc(db, 'soulWinningPeopleMet/LOADTEST-person-other'), {
      houseId: 'LOADTEST-other-house', homeHouseId: 'LOADTEST-other-house', territoryIds: ['LOADTEST-area-1'], assignedUids: ['assigned'],
      firstName: 'LOADTEST', lastName: 'Other', approxAgeGroup: 'adult', createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(1500), updatedAt: Timestamp.fromMillis(1500),
    });
    await setDoc(doc(db, 'soulWinningResearchRequests/LOADTEST-research-1'), {
      houseId: HOUSE, personMetId: null, territoryIds: ['LOADTEST-area-1'],
      requestedByUid: 'swlead', createdAt: Timestamp.fromMillis(2000), status: 'queued',
      note: 'LOADTEST seed', updatedAt: Timestamp.fromMillis(2000),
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
  const admin = dbOf('admin');

  await t('leader can read research request', () => allow(getDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-1'))));
  await t('admin can list research requests', () => allow(getDocs(collection(admin, 'soulWinningResearchRequests'))));
  await t('member cannot read research request', () => deny(getDoc(doc(assigned, 'soulWinningResearchRequests/LOADTEST-research-1'))));
  await t('member cannot list research requests', () => deny(getDocs(collection(assigned, 'soulWinningResearchRequests'))));
  await t('leader can create research request', () => allow(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-2'), requestDoc())));
  await t('member cannot create research request', () => deny(setDoc(doc(assigned, 'soulWinningResearchRequests/LOADTEST-research-member'), requestDoc({
    requestedByUid: 'assigned',
  }))));
  await t('research territoryIds must match the house', () => deny(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-tb'), requestDoc({
    territoryIds: ['tB'],
  }))));
  await t('research createdAt must be server time', () => deny(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-time'), requestDoc({
    createdAt: Timestamp.fromDate(new Date('2099-01-01')),
  }))));
  await t('research bad status denied', () => deny(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-status'), requestDoc({
    status: 'paused',
  }))));
  await t('leader can change research status', () => allow(updateDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-1'), {
    status: 'in_progress', updatedAt: serverTimestamp(),
  })));
  await t('member cannot change research status', () => deny(updateDoc(doc(assigned, 'soulWinningResearchRequests/LOADTEST-research-1'), {
    status: 'done', updatedAt: serverTimestamp(),
  })));
  await t('leader cannot change research houseId', () => deny(updateDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-1'), {
    houseId: 'LOADTEST-other', updatedAt: serverTimestamp(),
  })));
  await t('research request may name an adult at that house', () => allow(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-adult'), requestDoc({
    personMetId: 'LOADTEST-person-adult',
  }))));
  await t('research request refuses a teen personMetId', () => deny(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-teen'), requestDoc({
    personMetId: 'LOADTEST-person-teen',
  }))));
  await t('research request refuses a person from another house', () => deny(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-other'), requestDoc({
    personMetId: 'LOADTEST-person-other',
  }))));
  await t('research request refuses a missing personMetId', () => deny(setDoc(doc(lead, 'soulWinningResearchRequests/LOADTEST-research-missing'), requestDoc({
    personMetId: 'LOADTEST-person-missing',
  }))));

  const failed = results.filter((x) => !x).length;
  console.log('soul-research rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  await env.cleanup();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
