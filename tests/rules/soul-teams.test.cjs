// Rules checks for soul winning teams. Emulator only. LOADTEST ids.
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

function teamDoc(extra) {
  return Object.assign({
    name: 'LOADTEST North team',
    leaderUids: ['teamlead'],
    memberUids: ['assigned'],
    territoryIds: ['LOADTEST-area-1'],
    color: '#4f7394',
    createdByUid: 'swlead',
    createdAt: serverTimestamp(),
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
    await setDoc(doc(db, 'users/teamlead'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/assigned'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/outsider'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'soulWinningTeams/LOADTEST-team-1'), {
      name: 'LOADTEST seed team',
      leaderUids: ['teamlead'],
      memberUids: ['assigned'],
      territoryIds: ['LOADTEST-area-1'],
      color: '#4f7394',
      createdByUid: 'swlead',
      createdAt: Timestamp.fromMillis(1000),
      updatedAt: Timestamp.fromMillis(1000),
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
  const teamlead = dbOf('teamlead');
  const assigned = dbOf('assigned');
  const outsider = dbOf('outsider');

  await t('manager can create team', () => allow(setDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-2'), teamDoc())));
  await t('non-manager create denied', () => deny(setDoc(doc(assigned, 'soulWinningTeams/LOADTEST-team-member'), teamDoc({
    createdByUid: 'assigned',
  }))));
  await t('forged createdByUid denied', () => deny(setDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-forge'), teamDoc({
    createdByUid: 'assigned',
  }))));
  await t('team createdAt must be server time', () => deny(setDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-time'), teamDoc({
    createdAt: Timestamp.fromDate(new Date('2099-01-01')),
  }))));
  await t('oversize memberUids denied', () => deny(setDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-big'), teamDoc({
    memberUids: Array.from({ length: 51 }, (_, i) => 'u' + i),
  }))));
  await t('oversize leaderUids denied', () => deny(setDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-leaders'), teamDoc({
    leaderUids: ['a', 'b', 'c', 'd', 'e', 'f'],
  }))));
  await t('bad team name type denied', () => deny(setDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-name'), teamDoc({
    name: 12,
  }))));
  await t('bad team color denied', () => deny(setDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-color'), teamDoc({
    color: 'blue',
  }))));
  await t('member in team can read it', () => allow(getDoc(doc(assigned, 'soulWinningTeams/LOADTEST-team-1'))));
  await t('team leader can read it', () => allow(getDoc(doc(teamlead, 'soulWinningTeams/LOADTEST-team-1'))));
  await t('outsider cannot read team', () => deny(getDoc(doc(outsider, 'soulWinningTeams/LOADTEST-team-1'))));
  await t('member list teams by memberUids', async () => {
    const snap = await allow(getDocs(query(collection(assigned, 'soulWinningTeams'), where('memberUids', 'array-contains', 'assigned'))));
    if (snap.size < 1) throw new Error('expected teams');
  });
  await t('manager can list teams', () => allow(getDocs(collection(lead, 'soulWinningTeams'))));
  await t('team leader can update name and color', () => allow(updateDoc(doc(teamlead, 'soulWinningTeams/LOADTEST-team-1'), {
    name: 'LOADTEST renamed', color: '#112233', updatedAt: serverTimestamp(),
  })));
  await t('team leader cannot change memberUids', () => deny(updateDoc(doc(teamlead, 'soulWinningTeams/LOADTEST-team-1'), {
    memberUids: ['assigned', 'teamlead'], updatedAt: serverTimestamp(),
  })));
  await t('member editing a team denied', () => deny(updateDoc(doc(assigned, 'soulWinningTeams/LOADTEST-team-1'), {
    name: 'LOADTEST member edit', updatedAt: serverTimestamp(),
  })));
  await t('team leader cannot change leaderUids', () => deny(updateDoc(doc(teamlead, 'soulWinningTeams/LOADTEST-team-1'), {
    leaderUids: ['assigned'], updatedAt: serverTimestamp(),
  })));
  await t('member cannot delete team', () => deny(deleteDoc(doc(assigned, 'soulWinningTeams/LOADTEST-team-1'))));
  await t('manager can delete team', () => allow(deleteDoc(doc(lead, 'soulWinningTeams/LOADTEST-team-2'))));

  const failed = results.filter((x) => !x).length;
  console.log('soul-teams rules: ' + (results.length - failed) + '/' + results.length + ' passed');
  await env.cleanup();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
