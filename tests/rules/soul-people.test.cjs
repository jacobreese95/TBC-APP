// Rules checks for people met, prayer flags, and decisions. Emulator only.
// LOADTEST-prefixed fixture ids. Existing soul winning collections are not rewritten.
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

const HOUSE = 'LOADTEST-house-1';
const PERSON = 'LOADTEST-person-1';

function personDoc(extra) {
  return Object.assign({
    firstName: 'LOADTEST',
    lastName: 'Ann',
    approxAgeGroup: 'adult',
    phone: '',
    email: '',
    notes: 'LOADTEST met at the door',
    homeHouseId: HOUSE,
    territoryIds: ['LOADTEST-area-1'],
    assignedUids: ['assigned'],
    metAt: serverTimestamp(),
    metByUids: ['assigned'],
    metByNames: ['LOADTEST Assigned'],
    followUpWanted: true,
    prayerRequest: false,
    createdByUid: 'assigned',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, extra || {});
}

function decisionDoc(extra) {
  return Object.assign({
    personMetId: PERSON,
    houseId: HOUSE,
    type: 'salvation',
    notes: 'LOADTEST prayed to receive Christ',
    decidedAt: serverTimestamp(),
    recordedByUids: ['assigned'],
    recordedByNames: ['LOADTEST Assigned'],
    outingId: null,
    assignedUids: ['assigned'],
    territoryIds: ['LOADTEST-area-1'],
    createdByUid: 'assigned',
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
      assignedPeople: [{ uid: 'assigned', name: 'LOADTEST Assigned', responseStatus: 'accepted' }],
    });
    await setDoc(doc(db, 'soulWinningTerritories/LOADTEST-area-2'), {
      name: 'LOADTEST Area 2', assignedUids: ['outsider'],
      assignedPeople: [{ uid: 'outsider', name: 'LOADTEST Out', responseStatus: 'accepted' }],
    });
    await setDoc(doc(db, 'soulWinningHouses/' + HOUSE), {
      address: 'LOADTEST 100 Main St', normalizedAddress: 'loadtest 100 main st', addressKey: HOUSE,
      lat: 37.6872, lng: -97.3301, buildingId: null, territoryIds: ['LOADTEST-area-1'], assignedUids: ['assigned'],
      prayerRequest: false, lastVisitAt: null, lastOutcome: null, lastVisitorNames: [],
      summaryBullets: ['No visits yet', 'Log the first visit below'], visitCount: 0, legacyLeadIds: [],
      createdByUid: 'assigned', createdAt: Timestamp.fromMillis(1000), updatedAt: Timestamp.fromMillis(1000),
    });
    await setDoc(doc(db, 'soulWinningPeopleMet/LOADTEST-person-otherhouse'), {
      firstName: 'LOADTEST', lastName: 'Other', approxAgeGroup: 'adult', phone: '', email: '',
      notes: 'LOADTEST other', homeHouseId: 'LOADTEST-other-house', territoryIds: ['LOADTEST-area-1'], assignedUids: ['assigned'],
      metAt: Timestamp.fromMillis(2000), metByUids: ['assigned'], metByNames: ['LOADTEST Assigned'],
      followUpWanted: false, prayerRequest: false, createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(2000), updatedAt: Timestamp.fromMillis(2000),
    });
    await setDoc(doc(db, 'soulWinningPeopleMet/' + PERSON), {
      firstName: 'LOADTEST', lastName: 'Ann', approxAgeGroup: 'adult', phone: '', email: '',
      notes: 'LOADTEST seed', homeHouseId: HOUSE, territoryIds: ['LOADTEST-area-1'], assignedUids: ['assigned'],
      metAt: Timestamp.fromMillis(2000), metByUids: ['assigned'], metByNames: ['LOADTEST Assigned'],
      followUpWanted: false, prayerRequest: false, createdByUid: 'assigned',
      createdAt: Timestamp.fromMillis(2000), updatedAt: Timestamp.fromMillis(2000),
    });
    await setDoc(doc(db, 'soulWinningDecisions/LOADTEST-decision-1'), {
      personMetId: PERSON, houseId: HOUSE, type: 'salvation', notes: 'LOADTEST seed decision',
      decidedAt: Timestamp.fromMillis(3000), recordedByUids: ['assigned'], recordedByNames: ['LOADTEST Assigned'],
      outingId: null, assignedUids: ['assigned'], createdByUid: 'assigned', createdAt: Timestamp.fromMillis(3000),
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

  await t('assigned member can read person', () => allow(getDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON))));
  await t('outsider denied person read', () => deny(getDoc(doc(outsider, 'soulWinningPeopleMet/' + PERSON))));
  await t('manager can read person', () => allow(getDoc(doc(lead, 'soulWinningPeopleMet/' + PERSON))));
  await t('member list people by assignedUids', async () => {
    const snap = await allow(getDocs(query(collection(assigned, 'soulWinningPeopleMet'), where('assignedUids', 'array-contains', 'assigned'))));
    if (snap.size < 1) throw new Error('expected people');
  });
  await t('manager can list people', async () => {
    const snap = await allow(getDocs(collection(lead, 'soulWinningPeopleMet')));
    if (snap.size < 1) throw new Error('expected manager people list');
  });
  await t('member unfiltered people list denied', () => deny(getDocs(collection(assigned, 'soulWinningPeopleMet'))));
  await t('outsider array-contains own uid sees no people', async () => {
    const snap = await allow(getDocs(query(collection(outsider, 'soulWinningPeopleMet'), where('assignedUids', 'array-contains', 'outsider'))));
    if (snap.size !== 0) throw new Error('outsider should see no people');
  });

  await t('assigned member can create person at house', () => allow(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-2'), personDoc())));
  await t('assigned member can create street person', () => allow(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-street'), personDoc({
    homeHouseId: null, lat: 37.6872, lng: -97.3301,
  }))));
  await t('child age group denied', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-child'), personDoc({ approxAgeGroup: 'child' }))));
  await t('caller missing from metByUids denied', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-metby'), personDoc({ metByUids: ['outsider'] }))));
  await t('person linked to missing house denied', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-nohouse'), personDoc({ homeHouseId: 'LOADTEST-missing-house' }))));
  await t('member cannot create person in unassigned area', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-other'), personDoc({
    homeHouseId: null, lat: 37.68, lng: -97.32, territoryIds: ['LOADTEST-area-2'], assignedUids: ['assigned'],
  }))));
  await t('member can update person notes', () => allow(updateDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON), {
    notes: 'LOADTEST follow up', updatedAt: serverTimestamp(),
  })));
  await t('member cannot change person territoryIds', () => deny(updateDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON), {
    territoryIds: ['LOADTEST-area-2'], updatedAt: serverTimestamp(),
  })));
  await t('member cannot change person createdAt', () => deny(updateDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON), {
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  })));
  await t('member cannot delete person', () => deny(deleteDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON))));
  await t('manager can delete person', () => allow(deleteDoc(doc(lead, 'soulWinningPeopleMet/LOADTEST-person-2'))));

  await t('member can set house prayer request map', () => allow(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
    prayerRequest: { text: 'LOADTEST pray for healing', active: true, updatedAt: serverTimestamp(), updatedByUid: 'assigned' },
    updatedAt: serverTimestamp(),
  })));
  await t('legacy boolean prayerRequest still allowed on manager update', () => allow(updateDoc(doc(lead, 'soulWinningHouses/' + HOUSE), {
    prayerRequest: false, updatedAt: serverTimestamp(),
  })));
  await t('prayer request with wrong updater denied', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
    prayerRequest: { text: 'LOADTEST', active: true, updatedAt: serverTimestamp(), updatedByUid: 'outsider' },
    updatedAt: serverTimestamp(),
  })));

  await t('assigned member can read decision', () => allow(getDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-1'))));
  await t('outsider denied decision read', () => deny(getDoc(doc(outsider, 'soulWinningDecisions/LOADTEST-decision-1'))));
  await t('member list decisions by assignedUids', async () => {
    const snap = await allow(getDocs(query(collection(assigned, 'soulWinningDecisions'), where('assignedUids', 'array-contains', 'assigned'))));
    if (snap.size < 1) throw new Error('expected decisions');
  });
  await t('manager can list decisions', () => allow(getDocs(collection(lead, 'soulWinningDecisions'))));
  await t('member unfiltered decision list denied', () => deny(getDocs(collection(assigned, 'soulWinningDecisions'))));
  await t('assigned member can create decision', () => allow(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-2'), decisionDoc())));
  await t('decision needs house or person', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-none'), decisionDoc({ houseId: null, personMetId: null }))));
  await t('decision linked to missing house denied', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-missing'), decisionDoc({ houseId: 'LOADTEST-missing-house', personMetId: null }))));
  await t('decision bad type denied', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-bad'), decisionDoc({ type: 'miracle' }))));
  await t('decision caller missing from recordedByUids denied', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-rec'), decisionDoc({ recordedByUids: ['outsider'] }))));
  await t('decision createdAt must be server time', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-time'), decisionDoc({ createdAt: Timestamp.fromDate(new Date('2099-01-01')) }))));
  await t('member cannot update decision', () => deny(updateDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-1'), { notes: 'changed' })));
  await t('manager cannot update decision', () => deny(updateDoc(doc(lead, 'soulWinningDecisions/LOADTEST-decision-1'), { notes: 'changed' })));
  await t('admin can update decision', () => allow(updateDoc(doc(admin, 'soulWinningDecisions/LOADTEST-decision-1'), { notes: 'LOADTEST admin edit' })));
  await t('member cannot delete decision', () => deny(deleteDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-1'))));
  await t('admin can delete decision', () => allow(deleteDoc(doc(admin, 'soulWinningDecisions/LOADTEST-decision-2'))));

  await t('visit can link an existing decision', () => allow(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-dec'), {
    outcome: 'talked_good', notes: 'LOADTEST', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'],
    outingId: null, decision: 'LOADTEST-decision-1', createdByUid: 'assigned', createdAt: serverTimestamp(),
  })));
  await t('visit cannot link a missing decision', () => deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-nodec'), {
    outcome: 'talked_good', notes: 'LOADTEST', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'],
    outingId: null, decision: 'LOADTEST-missing-decision', createdByUid: 'assigned', createdAt: serverTimestamp(),
  })));

  await t('manager resync can update person assignedUids', () => allow(updateDoc(doc(lead, 'soulWinningPeopleMet/' + PERSON), {
    assignedUids: ['assigned', 'outsider'], updatedAt: serverTimestamp(),
  })));
  await t('SM-10 member cannot stuff person assignedUids', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-stuff'), personDoc({
    assignedUids: ['assigned', 'outsider'],
  }))));
  await t('SM-10 member street person must match one territory assignedUids', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-street-bad'), personDoc({
    homeHouseId: null, lat: 37.6872, lng: -97.3301, assignedUids: ['assigned', 'outsider'],
  }))));
  await t('SM-10 member decision assignedUids must match the house', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-stuff'), decisionDoc({
    assignedUids: ['assigned', 'outsider'],
  }))));
  await t('SM-12 person with five territoryIds rejected', () => deny(setDoc(doc(lead, 'soulWinningPeopleMet/LOADTEST-person-five'), personDoc({
    createdByUid: 'swlead', metByUids: ['swlead'],
    territoryIds: ['a', 'b', 'c', 'd', 'e'],
  }))));

  await t('SM-13 visit logging works after a prayer request is saved', async () => {
    await allow(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
      prayerRequest: { text: 'LOADTEST pray', active: true, updatedAt: serverTimestamp(), updatedByUid: 'assigned' },
      updatedAt: serverTimestamp(),
    }));
    await allow(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
      lastOutcome: 'left_flyer', visitCount: 1, updatedAt: serverTimestamp(),
    }));
    await allow(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-prayer'), {
      outcome: 'left_flyer', notes: 'LOADTEST', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'],
      outingId: null, createdByUid: 'assigned', createdAt: serverTimestamp(),
    }));
  });
  await t('SM-13 person notes edit works when prayer request is unchanged', async () => {
    await allow(updateDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON), {
      prayerRequest: { text: 'LOADTEST person pray', active: true, updatedAt: serverTimestamp(), updatedByUid: 'assigned' },
      updatedAt: serverTimestamp(),
    }));
    await allow(updateDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON), {
      notes: 'LOADTEST notes after prayer', updatedAt: serverTimestamp(),
    }));
  });
  await t('SM-13 changing prayer request still requires the caller', () => deny(updateDoc(doc(assigned, 'soulWinningHouses/' + HOUSE), {
    prayerRequest: { text: 'LOADTEST hijack', active: true, updatedAt: serverTimestamp(), updatedByUid: 'outsider' },
    updatedAt: serverTimestamp(),
  })));
  await t('SM-13 manager resync works on a house with a prayer request', () => allow(updateDoc(doc(lead, 'soulWinningHouses/' + HOUSE), {
    assignedUids: ['assigned'], updatedAt: serverTimestamp(),
  })));
  await t('SM-13 manager resync works on a person with a prayer request', () => allow(updateDoc(doc(lead, 'soulWinningPeopleMet/' + PERSON), {
    assignedUids: ['assigned'], updatedAt: serverTimestamp(),
  })));

  await t('SM-11 manager can update decision assignedUids only', () => allow(updateDoc(doc(lead, 'soulWinningDecisions/LOADTEST-decision-1'), {
    assignedUids: ['assigned', 'assigned2'], territoryIds: ['LOADTEST-area-1'],
  })));
  await t('SM-11 manager cannot change decision notes', () => deny(updateDoc(doc(lead, 'soulWinningDecisions/LOADTEST-decision-1'), {
    notes: 'LOADTEST manager edit',
  })));
  await t('SM-11 manager can clear person territoryIds', () => allow(updateDoc(doc(lead, 'soulWinningPeopleMet/' + PERSON), {
    territoryIds: [], assignedUids: [], updatedAt: serverTimestamp(),
  })));

  await t('SM-14 decision person must belong to the house', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-mismatch'), decisionDoc({
    personMetId: 'LOADTEST-person-otherhouse', houseId: HOUSE,
  }))));
  await t('SM-14 member cannot link a person they are not assigned to', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'soulWinningPeopleMet/LOADTEST-person-unassigned'), {
        firstName: 'LOADTEST', lastName: 'Hidden', approxAgeGroup: 'adult', phone: '', email: '',
        notes: '', homeHouseId: HOUSE, territoryIds: ['LOADTEST-area-1'], assignedUids: ['outsider'],
        metAt: Timestamp.fromMillis(2000), metByUids: ['outsider'], metByNames: ['LOADTEST Out'],
        followUpWanted: false, prayerRequest: false, createdByUid: 'outsider',
        createdAt: Timestamp.fromMillis(2000), updatedAt: Timestamp.fromMillis(2000),
      });
    });
    await deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-unassigned'), decisionDoc({
      personMetId: 'LOADTEST-person-unassigned', houseId: HOUSE,
    })));
  });
  await t('SM-15 visit cannot link a decision from another house', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'soulWinningDecisions/LOADTEST-decision-other'), {
        houseId: 'LOADTEST-other-house', personMetId: null, type: 'salvation', notes: '',
        decidedAt: Timestamp.fromMillis(3000), recordedByUids: ['assigned'], recordedByNames: ['LOADTEST Assigned'],
        outingId: null, assignedUids: ['assigned'], createdByUid: 'assigned', createdAt: Timestamp.fromMillis(3000),
      });
    });
    await deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-wrongdec'), {
      outcome: 'talked_good', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'],
      outingId: null, decision: 'LOADTEST-decision-other', createdByUid: 'assigned', createdAt: serverTimestamp(),
    }));
  });
  await t('SM-15 member cannot link another member decision', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'soulWinningDecisions/LOADTEST-decision-teammate'), {
        houseId: HOUSE, personMetId: null, type: 'salvation', notes: '',
        decidedAt: Timestamp.fromMillis(3000), recordedByUids: ['outsider'], recordedByNames: ['LOADTEST Out'],
        outingId: null, assignedUids: ['assigned'], createdByUid: 'outsider', createdAt: Timestamp.fromMillis(3000),
      });
    });
    await deny(setDoc(doc(assigned, 'soulWinningHouses/' + HOUSE + '/visits/LOADTEST-visit-teammate'), {
      outcome: 'talked_good', notes: '', visitorUids: ['assigned'], visitorNames: ['LOADTEST Assigned'],
      outingId: null, decision: 'LOADTEST-decision-teammate', createdByUid: 'assigned', createdAt: serverTimestamp(),
    }));
  });
  await t('SM-17 house-linked person cannot forge territoryIds', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-forge'), personDoc({
    territoryIds: ['LOADTEST-area-2'],
  }))));
  await t('SM-16 house-linked person rejects out-of-range lat', () => deny(setDoc(doc(assigned, 'soulWinningPeopleMet/LOADTEST-person-lat'), personDoc({
    lat: 999, lng: -97.3301,
  }))));
  await t('SM-18 member decision territoryIds must match the house', () => deny(setDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-tb'), decisionDoc({
    houseId: HOUSE, personMetId: null, territoryIds: ['tB'],
  }))));
  await t('SM-19 former assignee loses house read after access is cleared', async () => {
    await allow(updateDoc(doc(lead, 'soulWinningHouses/' + HOUSE), {
      assignedUids: [], territoryIds: [], updatedAt: serverTimestamp(),
    }));
    await deny(getDoc(doc(assigned, 'soulWinningHouses/' + HOUSE)));
    await allow(getDoc(doc(lead, 'soulWinningHouses/' + HOUSE)));
  });
  await t('SM-19 former assignee loses person read after access is cleared', async () => {
    await allow(updateDoc(doc(lead, 'soulWinningPeopleMet/' + PERSON), {
      assignedUids: [], territoryIds: [], updatedAt: serverTimestamp(),
    }));
    await deny(getDoc(doc(assigned, 'soulWinningPeopleMet/' + PERSON)));
  });
  await t('SM-19 former assignee loses decision read after access is cleared', async () => {
    await allow(updateDoc(doc(lead, 'soulWinningDecisions/LOADTEST-decision-1'), {
      assignedUids: [], territoryIds: [],
    }));
    await deny(getDoc(doc(assigned, 'soulWinningDecisions/LOADTEST-decision-1')));
  });

  const failed = results.filter((x) => !x).length;
  console.log('soul-people rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  await env.cleanup();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
