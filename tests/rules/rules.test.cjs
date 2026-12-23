// Emulator rules tests for the TBC-APP draft rules. Project: demo-tbc (never the live project).
const fs = require('fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } =
  require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField, collection, getDocs, query, where, addDoc, serverTimestamp, Timestamp } =
  require('firebase/firestore');
const { ref, uploadBytes, getBytes, deleteObject, listAll } = require('firebase/storage');

let env;
const results = [];
async function t(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('PASS', name); }
  catch (e) { results.push({ name, ok: false, err: String(e && e.message || e).slice(0, 300) }); console.log('FAIL', name, '-', String(e && e.message || e).slice(0, 300)); }
}
const allow = (p) => assertSucceeds(p);
const deny = (p) => assertFails(p);

const U = {
  admin:    { approved: true,  role: 'admin',  leaderOf: [], ministries: [] },
  claimadm: { approved: true,  role: 'member', leaderOf: ['LOADTEST DM Group'], ministries: [] }, // admin only via claim
  leader:   { approved: true,  role: 'leader', leaderOf: ['Music Ministry'], ministries: ['Music Ministry'] },
  swlead:   { approved: true,  role: 'leader', leaderOf: ['Soul Winning'], ministries: [] },
  music:    { approved: true,  role: 'member', leaderOf: ['LOADTEST DM Group'], ministries: ['Music Ministry'] },
  nursery:  { approved: true,  role: 'member', leaderOf: ['LOADTEST DM Group'], ministries: ['Nursery'] },
  pending:  { approved: false, role: 'member', leaderOf: [], ministries: [] },
  sneaky:   { approved: false, role: 'member', leaderOf: [], ministries: [] },
};

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [id, d] of Object.entries(U)) await setDoc(doc(db, 'users', id), { name: id, email: id + '@example.com', ...d });
    await setDoc(doc(db, 'events', 'pub'), { title: 'Sunday Worship', ministry: 'Whole Church', public: true, date: '2026-12-27' });
    await setDoc(doc(db, 'events', 'priv'), { title: 'Nursery meeting', ministry: 'Nursery', public: false, date: '2026-12-28' });
    await setDoc(doc(db, 'events', 'legacyWC'), { title: 'Legacy WC', ministry: 'Whole Church', date: '2026-12-29' });
    await setDoc(doc(db, 'events', 'legacyNur'), { title: 'Legacy Nursery', ministry: 'Nursery', date: '2026-12-29' });
    await setDoc(doc(db, 'events', 'sched'), { title: 'Song', ministry: 'Music Ministry', assignedToUid: 'music', songLeadUid: 'music',
      assignedPeople: [{ uid: 'music', name: 'music' }], assignmentStatus: 'pending', date: '2026-12-27' });
    // assignedUids fixtures (group / multi-person assignments)
    const grp = { title: 'Group', ministry: 'Music Ministry', date: '2026-12-27', createdByUid: 'leader', assignedToUid: 'music',
      songLeadUid: 'music', assignedPeople: [{ uid: 'music', name: 'm' }, { uid: 'music2', name: 'm2' }],
      assignedUids: ['music', 'music2'], groupName: 'Group', assignmentStatus: 'pending' };
    await setDoc(doc(db, 'events', 'grp'), grp);
    await setDoc(doc(db, 'events', 'grp2'), grp);
    await setDoc(doc(db, 'events', 'mediaGrp'), { title: 'Media', ministry: 'Media', date: '2026-12-27', createdByUid: 'admin',
      assignedToUid: 'plain', assignedPeople: [{ uid: 'plain', name: 'p' }, { uid: 'music2', name: 'm2' }],
      assignedUids: ['plain', 'music2'], assignmentStatus: 'pending' }); // no songLeadUid (Media/Nursery/Sentry)
    await setDoc(doc(db, 'events', 'auStr'), { ...grp, assignedUids: 'music2' });
    await setDoc(doc(db, 'events', 'auMap'), { ...grp, assignedUids: { music2: true } });
    await setDoc(doc(db, 'events', 'auNull'), { ...grp, assignedUids: null });
    await setDoc(doc(db, 'events', 'pendGrp'), { ...grp, assignedUids: ['music', 'unappr'] });
    await setDoc(doc(db, 'users', 'unappr'), { name: 'unappr', approved: false, role: 'member', leaderOf: [], ministries: [] });
    await setDoc(doc(db, 'events', 'nurGrp'), { ...grp, ministry: 'Nursery', assignedToUid: 'nursery', songLeadUid: 'nursery', assignedUids: ['nursery'] });
    await setDoc(doc(db, 'scheduleRequests', 'rq2'), { eventId: 'grp', assignedToUid: 'music2', createdByUid: 'leader', status: 'pending', ministry: 'Music Ministry', assignedUids: ['music', 'music2'] });
    await setDoc(doc(db, 'scheduleRequests', 'rqU'), { eventId: 'grp', assignedToUid: 'unappr', createdByUid: 'leader', status: 'pending', ministry: 'Music Ministry' });
    await setDoc(doc(db, 'scheduleRequests', 'rqN'), { eventId: 'nurGrp', assignedToUid: 'nursery', createdByUid: 'nurlead', status: 'pending', ministry: 'Nursery' });
    await setDoc(doc(db, 'scheduleRequests', 'rqN2'), { eventId: 'nurGrp', assignedToUid: 'nursery', createdByUid: 'nurlead', status: 'pending', ministry: 'Nursery' });
    await setDoc(doc(db, 'scheduleRequests', 'rqNoMin'), { assignedToUid: 'music', createdByUid: 'leader', status: 'pending' });
    await setDoc(doc(db, 'users', 'musicrole'), { name: 'musicrole', approved: true, role: 'leader', leaderOf: ['Nursery'], ministries: ['Music Ministry', 'Nursery'] });
    await setDoc(doc(db, 'users', 'music2'), { name: 'music2', approved: true, role: 'member', leaderOf: ['LOADTEST DM Group'], ministries: ['Music Ministry'] });
    await setDoc(doc(db, 'users', 'nurlead'), { name: 'nurlead', approved: true, role: 'leader', leaderOf: ['Nursery'], ministries: ['Nursery'] });
    await setDoc(doc(db, 'scheduleRequests', 'r1'), { eventId: 'sched', assignedToUid: 'music', createdByUid: 'leader', status: 'pending', ministry: 'Music Ministry' });
    await setDoc(doc(db, 'chats', 'Nursery'), {});
    await setDoc(doc(db, 'chats/Nursery/messages', 'm1'), { text: 'hi', uid: 'nursery', name: 'nursery', isPrayer: false });
    await setDoc(doc(db, 'conversations', 'music__nursery'), { participants: ['music', 'nursery'], lastMessage: 'hello' });
    await setDoc(doc(db, 'conversations/music__nursery/messages', 'd1'), { senderId: 'music', text: 'hello' });
    await setDoc(doc(db, 'messages', 'dm1'), { kind: 'dm', cid: 'music__nursery', participants: ['music', 'nursery'], senderId: 'music', recipientId: 'nursery', text: 'compat dm' });
    await setDoc(doc(db, 'users/nursery/fcmTokens', 't1'), { token: 'tok' });
    await setDoc(doc(db, 'users', 'plain'), { name: 'plain', approved: true, role: 'member', leaderOf: ['LOADTEST DM Group'], ministries: ['Media'] });
    await setDoc(doc(db, 'users', 'pend2'), { name: 'pend2', approved: false, role: 'member', leaderOf: [], ministries: [] });
    await setDoc(doc(db, 'photos', 'p1'), { uploadedByUid: 'music', caption: 'x', storagePath: 'church-photos/music/a.jpg' });
    await setDoc(doc(db, 'soulWinningTerritories', 'terr1'), { name: 'Area', assignedUids: ['nursery'], assignedPeople: [{ uid: 'nursery', name: 'n', responseStatus: 'pending' }] });
    await setDoc(doc(db, 'soulWinningAssignments', 'sa1'), { territoryId: 'terr1', assignedToUid: 'nursery', createdByUid: 'swlead', status: 'pending' });
    await setDoc(doc(db, 'settings', 'homeLayout'), { tileOrder: [] });
    await setDoc(doc(db, 'website', 'home'), { feature1Title: 'Welcome' });
    // public event that carries assignee data (exposure fixture)
    await setDoc(doc(db, 'events', 'pubAssigned'), { title: 'Nursery - Sunday', ministry: 'Nursery', public: true, date: '2026-12-27',
      assignedToUid: 'nursery', assignedToName: 'Nursery A: nursery', assignedUids: ['nursery'],
      assignedPeople: [{ uid: 'nursery', name: 'nursery', role: 'Nursery A' }], assignmentStatus: 'pending',
      createdByUid: 'nurlead', createdByName: 'nurlead@example.com' });
    await setDoc(doc(db, 'musicGroups', 'g1'), { name: 'Group', memberUids: ['music'] });
  });
}

const dbOf = (uid, claims) => (uid ? env.authenticatedContext(uid, claims || {}).firestore() : env.unauthenticatedContext().firestore());
const stOf = (uid, claims) => (uid ? env.authenticatedContext(uid, claims || {}).storage() : env.unauthenticatedContext().storage());
const bytes = (n) => new Uint8Array(n);

async function main() {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc',
    firestore: { rules: fs.readFileSync('../../firestore.rules', 'utf8'), ...require('./emulator-target.cjs').firestoreEmulatorTarget() },
    storage: { rules: fs.readFileSync('../../storage.rules', 'utf8'), host: '127.0.0.1', port: 9299 },
  });
  await env.clearFirestore();
  await env.clearStorage();
  await seed();

  const anon = dbOf(null), pending = dbOf('pending'), sneaky = dbOf('sneaky');
  const music = dbOf('music'), nursery = dbOf('nursery'), leader = dbOf('leader'), admin = dbOf('admin');
  const claimadm = dbOf('claimadm', { admin: true }), swlead = dbOf('swlead'), plain = dbOf('plain');
  const music2 = dbOf('music2'), nurlead = dbOf('nurlead'), unappr = dbOf('unappr'), musicrole = dbOf('musicrole'), pend2 = dbOf('pend2');

  console.log('\n== Unauthenticated reads');
  await t('anon cannot list users', () => deny(getDocs(collection(anon, 'users'))));
  await t('anon cannot read a user doc', () => deny(getDoc(doc(anon, 'users/music'))));
  await t('anon cannot read public event directly (events are approved-only; public page uses Worker)', () => deny(getDoc(doc(anon, 'events/pub'))));
  await t('anon cannot read private event', () => deny(getDoc(doc(anon, 'events/priv'))));
  await t('anon cannot read legacy Whole Church event without explicit public flag', () => deny(getDoc(doc(anon, 'events/legacyWC'))));
  await t('approved member can read legacy Whole Church event', () => allow(getDoc(doc(music, 'events/legacyWC'))));
  await t('anon cannot query events where ministry==Whole Church', () => deny(getDocs(query(collection(anon, 'events'), where('ministry', '==', 'Whole Church')))));
  await t('anon cannot read legacy Nursery event', () => deny(getDoc(doc(anon, 'events/legacyNur'))));
  await t('anon cannot query events where public==true (events are approved-only; public page uses Worker)', () => deny(getDocs(query(collection(anon, 'events'), where('public', '==', true)))));
  await t('anon cannot list all events', () => deny(getDocs(collection(anon, 'events'))));
  await t('anon can read website/home', () => allow(getDoc(doc(anon, 'website/home'))));
  await t('anon cannot read chats', () => deny(getDocs(collection(anon, 'chats/Nursery/messages'))));
  await t('anon cannot read photos', () => deny(getDocs(collection(anon, 'photos'))));

  console.log('\n== Pending (signed in, not approved)');
  await t('pending can read own profile', () => allow(getDoc(doc(pending, 'users/pending'))));
  await t('pending cannot read another user', () => deny(getDoc(doc(pending, 'users/music'))));
  await t('pending cannot list users', () => deny(getDocs(collection(pending, 'users'))));
  await t('pending cannot read private events', () => deny(getDoc(doc(pending, 'events/priv'))));
  await t('pending cannot read ministry chat', () => deny(getDocs(collection(pending, 'chats/Nursery/messages'))));
  await t('pending cannot read compat DMs', () => deny(getDocs(collection(pending, 'messages'))));

  console.log('\n== Self-approval / privilege escalation');
  await t('pending CANNOT self-approve', () => deny(updateDoc(doc(pending, 'users/pending'), { approved: true })));
  await t('pending CANNOT self-promote to admin', () => deny(updateDoc(doc(pending, 'users/pending'), { approved: true, role: 'admin' })));
  await t('pending CANNOT self-promote to leader', () => deny(updateDoc(doc(pending, 'users/pending'), { role: 'leader', leaderOf: ['Nursery'] })));
  await t('member CANNOT self-promote to admin', () => deny(updateDoc(doc(music, 'users/music'), { role: 'admin' })));
  await t('member CANNOT change own ministries', () => deny(updateDoc(doc(music, 'users/music'), { ministries: ['Music Ministry', 'Nursery'] })));
  await t('member CANNOT change own leaderOf', () => deny(updateDoc(doc(music, 'users/music'), { leaderOf: ['Whole Church'] })));
  await t('member CANNOT set admin:true flag on self', () => deny(setDoc(doc(music, 'users/music'), { admin: true }, { merge: true })));
  await t('member CANNOT edit another user role', () => deny(updateDoc(doc(music, 'users/nursery'), { role: 'admin' })));
  await t('member CANNOT write privilege fields on another user', () => deny(updateDoc(doc(music, 'users/nursery'), { approved: false })));
  await t('member CANNOT delete own profile', () => deny(deleteDoc(doc(music, 'users/music'))));
  await t('new signup can create own pending member profile', () => allow(setDoc(doc(dbOf('newuser'), 'users/newuser'),
    { name: 'New', email: 'n@example.com', approved: false, role: 'member', ministries: [], createdAt: new Date() })));
  await t('new signup CANNOT create own profile pre-approved', () => deny(setDoc(doc(dbOf('newuser2'), 'users/newuser2'),
    { name: 'New', approved: true, role: 'member', ministries: [] })));
  await t('new signup CANNOT create own profile as admin', () => deny(setDoc(doc(dbOf('newuser3'), 'users/newuser3'),
    { name: 'New', approved: false, role: 'admin', ministries: [] })));
  await t('new signup CANNOT create own profile with leaderOf', () => deny(setDoc(doc(dbOf('newuser4'), 'users/newuser4'),
    { name: 'New', approved: false, role: 'member', leaderOf: ['Media'] })));
  await t('new signup CANNOT create own profile with ministries', () => deny(setDoc(doc(dbOf('newuser5'), 'users/newuser5'),
    { name: 'New', approved: false, role: 'member', ministries: ['Media'] })));
  await t('user CANNOT create a profile for someone else', () => deny(setDoc(doc(dbOf('newuser6'), 'users/victim'),
    { name: 'x', approved: false, role: 'member' })));
  await t('admin CAN approve pending user', () => allow(updateDoc(doc(admin, 'users/sneaky'), { approved: true })));
  await t('admin CAN set role/leaderOf/ministries', () => allow(updateDoc(doc(admin, 'users/nursery'), { role: 'leader', leaderOf: ['Nursery'], ministries: ['Nursery'] })));
  await t('claim-admin (custom claim, role member) CAN approve', () => allow(updateDoc(doc(claimadm, 'users/pending'), { approved: true })));
  await t('admin CANNOT set invalid role value', () => deny(updateDoc(doc(admin, 'users/nursery'), { role: 'superuser' })));

  console.log('\n== Own profile edits');
  await t('member can edit own safe fields', () => allow(updateDoc(doc(music, 'users/music'), { name: 'New Name', phone: '555', theme: 'dark' })));
  await t('member can update own chatReads/dmReads maps', () => allow(updateDoc(doc(music, 'users/music'), { 'chatReads.Whole Church': new Date(), 'dmReads.x': new Date() })));
  await t('member cannot save own websiteHome copy (retired, F-SC2)', () => deny(setDoc(doc(music, 'users/music'), { websiteHome: { a: 1 } }, { merge: true })));
  await t('pending can edit own name', () => allow(updateDoc(doc(dbOf('sneaky'), 'users/sneaky'), { name: 'S' })));
  await t('member cannot write unknown field on own doc', () => deny(updateDoc(doc(music, 'users/music'), { somethingElse: 1 })));
  await t('member cannot write oversized name', () => deny(updateDoc(doc(music, 'users/music'), { name: 'x'.repeat(200) })));
  await t('music leader can mirror musicGroupNames onto member', () => allow(setDoc(doc(leader, 'users/music'), { musicGroupNames: ['Group'] }, { merge: true })));
  await t('plain member cannot mirror musicGroupNames onto another member', () => deny(setDoc(doc(nursery, 'users/music'), { musicGroupNames: ['Group'] }, { merge: true })));
  await t('music leader cannot change another member role via mirror', () => deny(setDoc(doc(leader, 'users/music'), { musicGroupNames: ['G'], role: 'admin' }, { merge: true })));

  console.log('\n== Approved member reads');
  await t('member can query users where approved==true', () => allow(getDocs(query(collection(music, 'users'), where('approved', '==', true)))));
  await t('member cannot list all users', () => deny(getDocs(collection(music, 'users'))));
  await t('member cannot query pending users', () => deny(getDocs(query(collection(music, 'users'), where('approved', '==', false)))));
  await t('admin can list all users', () => allow(getDocs(collection(admin, 'users'))));
  await t('member can list all events', () => allow(getDocs(collection(music, 'events'))));
  await t('member can read settings/homeLayout', () => allow(getDoc(doc(music, 'settings/homeLayout'))));
  await t('member cannot write settings/homeLayout', () => deny(setDoc(doc(music, 'settings/homeLayout'), { tileOrder: ['x'] })));
  await t('admin can write settings/homeLayout', () => allow(setDoc(doc(admin, 'settings/homeLayout'), { tileOrder: ['x'] })));
  await t('member cannot write website/home', () => deny(setDoc(doc(music, 'website/home'), { feature1Title: 'hack' })));
  await t('admin can write website/home', () => allow(setDoc(doc(admin, 'website/home'), { feature1Title: 'Welcome' })));
  await t('admin cannot delete website/home (F-SC2)', () => deny(deleteDoc(doc(admin, 'website/home'))));
  await t('anon cannot list website (F-SC2)', () => deny(getDocs(collection(anon, 'website'))));

  console.log('\n== Ministry chats');
  await t('nursery member reads Nursery room', () => allow(getDocs(collection(nursery, 'chats/Nursery/messages'))));
  await t('nursery member posts in Nursery room', () => allow(addDoc(collection(nursery, 'chats/Nursery/messages'), { text: 'hello', uid: 'nursery', name: 'n', isPrayer: false, createdAt: serverTimestamp() })));
  await t('music member CANNOT read Nursery room', () => deny(getDocs(collection(music, 'chats/Nursery/messages'))));
  await t('music member CANNOT post in Nursery room', () => deny(addDoc(collection(music, 'chats/Nursery/messages'), { text: 'x', uid: 'music', name: 'm', isPrayer: false, createdAt: new Date() })));
  await t('music member can read Whole Church', () => allow(getDocs(collection(music, 'chats/Whole Church/messages'))));
  await t('music leader (leaderOf Music) can read Music Ministry', () => allow(getDocs(collection(leader, 'chats/Music Ministry/messages'))));
  await t('admin can read Nursery room', () => allow(getDocs(collection(admin, 'chats/Nursery/messages'))));
  await t('cannot spoof uid on chat message', () => deny(addDoc(collection(nursery, 'chats/Nursery/messages'), { text: 'x', uid: 'admin', name: 'n', isPrayer: false, createdAt: new Date() })));
  await t('cannot post empty chat message', () => deny(addDoc(collection(nursery, 'chats/Nursery/messages'), { text: '', uid: 'nursery', name: 'n', isPrayer: false, createdAt: new Date() })));
  await t('cannot post oversized chat message', () => deny(addDoc(collection(nursery, 'chats/Nursery/messages'), { text: 'x'.repeat(4001), uid: 'nursery', name: 'n', isPrayer: false, createdAt: new Date() })));
  await t('unknown room denied to members', () => deny(addDoc(collection(music, 'chats/LOADTEST-Nursery/messages'), { text: 'x', uid: 'music' })));

  console.log('\n== Events');
  await t('music leader creates Music event', () => allow(addDoc(collection(leader, 'events'), { title: 'Practice', ministry: 'Music Ministry', date: '2027-01-03', createdByUid: 'leader' })));
  await t('music leader cannot create Nursery event', () => deny(addDoc(collection(leader, 'events'), { title: 'X', ministry: 'Nursery', date: '2027-01-03', createdByUid: 'leader' })));
  await t('member cannot create event', () => deny(addDoc(collection(music, 'events'), { title: 'X', ministry: 'Whole Church', createdByUid: 'music' })));
  await t('admin creates event for any ministry', () => allow(addDoc(collection(admin, 'events'), { title: 'X', ministry: 'Nursery', createdByUid: 'admin', public: false })));
  await t('[leaders-only] assignedToUid/songLeadUid cannot set assignmentStatus on event', () => deny(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'available' })));
  await t('[leaders-only] song lead cannot set assignmentStatus+song+title (respondRequest shape)', () => deny(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'unavailable', song: 'Amazing Grace', title: 'music — Amazing Grace' })));
  await t('[song lead] song lead CAN set title alone (no assignmentStatus) - flagged for decision', () => allow(updateDoc(doc(music, 'events/sched'), { title: 'music - New Song' })));
  await t('[song lead] song lead CAN set song+title without assignmentStatus - flagged for decision', () => allow(updateDoc(doc(music, 'events/sched'), { song: 'New Song', title: 'music - New Song' })));
  await t('[song lead] song lead cannot set song together with assignmentStatus', () => deny(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'available', song: 'New Song' })));
  await t('[song lead] song lead cannot change date alongside song', () => deny(updateDoc(doc(music, 'events/sched'), { song: 'New Song', date: '2030-01-01' })));
  await t('[song lead] song lead cannot change assignedUids alongside song', () => deny(updateDoc(doc(music, 'events/sched'), { song: 'New Song', assignedUids: ['music', 'nursery'] })));
  await t('[song lead] song lead cannot set oversized song', () => deny(updateDoc(doc(music, 'events/sched'), { song: 'x'.repeat(201) })));
  await t('assigned member cannot change event date', () => deny(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'available', date: '2030-01-01' })));
  await t('assigned member cannot change public flag', () => deny(updateDoc(doc(music, 'events/sched'), { public: true })));
  await t('assigned member cannot set invalid assignmentStatus', () => deny(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'whatever' })));
  await t('UNassigned member cannot change assignmentStatus', () => deny(updateDoc(doc(nursery, 'events/sched'), { assignmentStatus: 'available' })));
  await t('member cannot delete event', () => deny(deleteDoc(doc(music, 'events/sched'))));
  await t('music leader can edit/delete Music event', () => allow(deleteDoc(doc(leader, 'events/sched'))));

  console.log('\n== Events: assignedUids group members');
  await t('[leaders-only] assignedUids member (not assignedToUid/songLead) cannot set assignmentStatus', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available' })));
  await t('[leaders-only] assignedUids member cannot set assignmentStatus unavailable', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'unavailable' })));
  await t('assignedUids member cannot set song/title (not song lead)', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available', song: 'X', title: 'Group — X' })));
  await t('assignedUids member cannot change title alone', () => deny(updateDoc(doc(music2, 'events/grp'), { title: 'hijack' })));
  await t('assignedUids member cannot change event date', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available', date: '2030-01-01' })));
  await t('assignedUids member cannot set invalid assignmentStatus', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'whatever' })));
  await t('assignedUids member cannot change assignedUids', () => deny(updateDoc(doc(music2, 'events/grp'), { assignedUids: ['music', 'music2', 'nursery'] })));
  await t('assignedUids member cannot change assignedUids alongside status', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available', assignedUids: ['music2'] })));
  await t('assignedUids member cannot change assignedToUid', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available', assignedToUid: 'music2' })));
  await t('assignedUids member cannot change songLeadUid', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available', songLeadUid: 'music2' })));
  await t('assignedUids member cannot change assignedPeople', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available', assignedPeople: [] })));
  await t('assignedUids member cannot change public flag', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available', public: true })));
  await t('[leaders-only] song lead cannot set assignmentStatus+song+title on group event', () => deny(updateDoc(doc(music, 'events/grp2'), { assignmentStatus: 'available', song: 'Amazing Grace', title: 'Group — Amazing Grace' })));
  await t('[leaders-only] Media group member in assignedUids (no songLeadUid) cannot set assignmentStatus', () => deny(updateDoc(doc(music2, 'events/mediaGrp'), { assignmentStatus: 'available' })));
  await t('[leaders-only] Media primary assignee (assignedToUid, no songLeadUid) cannot set assignmentStatus', () => deny(updateDoc(doc(plain, 'events/mediaGrp'), { assignmentStatus: 'unavailable' })));
  await t('Media assignedUids member cannot set song', () => deny(updateDoc(doc(music2, 'events/mediaGrp'), { assignmentStatus: 'available', song: 'X' })));
  await t('non-member (not in assignedUids) cannot change assignmentStatus', () => deny(updateDoc(doc(nursery, 'events/grp'), { assignmentStatus: 'available' })));
  await t('non-member of Media group cannot change assignmentStatus', () => deny(updateDoc(doc(nursery, 'events/mediaGrp'), { assignmentStatus: 'available' })));
  await t('pending user listed in assignedUids cannot reply (not approved)', () => deny(updateDoc(doc(unappr, 'events/pendGrp'), { assignmentStatus: 'available' })));
  await t('non-assignee cannot self-add to assignedUids', () => deny(updateDoc(doc(nursery, 'events/grp'), { assignedUids: ['music', 'music2', 'nursery'] })));
  await t('non-assignee cannot self-add to assignedUids in same write as status', () => deny(updateDoc(doc(nursery, 'events/grp'), { assignmentStatus: 'available', assignedUids: ['music', 'music2', 'nursery'] })));
  await t('non-assignee cannot self-add via assignedToUid in same write', () => deny(updateDoc(doc(nursery, 'events/grp'), { assignmentStatus: 'available', assignedToUid: 'nursery' })));
  await t('non-assignee cannot self-add via songLeadUid in same write', () => deny(updateDoc(doc(nursery, 'events/grp'), { assignmentStatus: 'available', songLeadUid: 'nursery' })));
  await t('member cannot create event already assigning self', () => deny(setDoc(doc(nursery, 'events/newSelf'), { title: 'X', ministry: 'Music Ministry', createdByUid: 'nursery', assignedUids: ['nursery'] })));
  await t('assignedUids stored as string: uid is not treated as member', () => deny(updateDoc(doc(music2, 'events/auStr'), { assignmentStatus: 'available' })));
  await t('assignedUids stored as map: uid key is not treated as member', () => deny(updateDoc(doc(music2, 'events/auMap'), { assignmentStatus: 'available' })));
  await t('[leaders-only] assignedUids null: song lead cannot set assignmentStatus', () => deny(updateDoc(doc(music, 'events/auNull'), { assignmentStatus: 'available' })));
  await t('assignedUids null: non-assignee denied', () => deny(updateDoc(doc(music2, 'events/auNull'), { assignmentStatus: 'available' })));
  await t('music leader can set assignedUids on Music event', () => allow(updateDoc(doc(leader, 'events/grp'), { assignedUids: ['music', 'music2', 'nursery'] })));
  await t('admin can set assignedUids on any event', () => allow(updateDoc(doc(admin, 'events/mediaGrp'), { assignedUids: ['plain'] })));
  await t('nursery leader can set assignedUids on Nursery event', () => allow(updateDoc(doc(nurlead, 'events/nurGrp'), { assignedUids: ['nursery', 'music2'] })));
  await t('music leader cannot set assignedUids on Nursery event', () => deny(updateDoc(doc(leader, 'events/nurGrp'), { assignedUids: ['leader'] })));
  await t('nursery leader cannot set assignedUids on Music event', () => deny(updateDoc(doc(nurlead, 'events/grp'), { assignedUids: ['nurlead'] })));
  await t('leader creates event with assignedUids list', () => allow(addDoc(collection(leader, 'events'), { title: 'G', ministry: 'Music Ministry', date: '2027-01-03', createdByUid: 'leader', assignedToUid: 'music', assignedUids: ['music', 'music2'] })));
  await t('leader cannot write assignedUids as string', () => deny(updateDoc(doc(leader, 'events/grp'), { assignedUids: 'music' })));
  await t('leader cannot write assignedUids as map', () => deny(addDoc(collection(leader, 'events'), { title: 'G', ministry: 'Music Ministry', createdByUid: 'leader', assignedUids: { music: true } })));
  await t('member cannot create event with assignedUids', () => deny(addDoc(collection(music2, 'events'), { title: 'G', ministry: 'Music Ministry', createdByUid: 'music2', assignedUids: ['music2'] })));

  console.log('\n== Events: leaders-only assignmentStatus (decision b, strict)');
  await t('music leader can set assignmentStatus on Music event', () => allow(updateDoc(doc(leader, 'events/grp'), { assignmentStatus: 'available' })));
  await t('admin can set assignmentStatus on any event', () => allow(updateDoc(doc(admin, 'events/mediaGrp'), { assignmentStatus: 'unavailable' })));
  await t('nursery leader can set assignmentStatus on Nursery event', () => allow(updateDoc(doc(nurlead, 'events/nurGrp'), { assignmentStatus: 'available' })));
  await t('nursery leader cannot set assignmentStatus on Music event', () => deny(updateDoc(doc(nurlead, 'events/grp'), { assignmentStatus: 'available' })));
  await t('music leader cannot set assignmentStatus on Nursery event', () => deny(updateDoc(doc(leader, 'events/nurGrp'), { assignmentStatus: 'available' })));
  await t('non-song-lead assignedUids member cannot set song/title alone', () => deny(updateDoc(doc(music2, 'events/grp'), { song: 'X' })));
  await t('non-song-lead assignedUids member cannot set title alone', () => deny(updateDoc(doc(music2, 'events/grp'), { title: 'hijack' })));
  await t('Media assignedToUid (no songLeadUid) cannot set song/title', () => deny(updateDoc(doc(plain, 'events/mediaGrp'), { title: 'hijack' })));
  await t('unapproved song lead cannot set song', () => deny(updateDoc(doc(unappr, 'events/pendGrp'), { song: 'X' })));

  console.log('\n== scheduleRequests');
  await t('assignee queries own requests', () => allow(getDocs(query(collection(music, 'scheduleRequests'), where('assignedToUid', '==', 'music')))));
  await t('member cannot list all requests', () => deny(getDocs(collection(music, 'scheduleRequests'))));
  await t('other member cannot query someone elses requests', () => deny(getDocs(query(collection(music, 'scheduleRequests'), where('assignedToUid', '==', 'nursery')))));
  await t('[scope] nursery leader lists all requests -> see scoped tests', () => deny(getDocs(collection(leader, 'scheduleRequests'))));
  await t('assignee responds to own request', () => allow(updateDoc(doc(music, 'scheduleRequests/r1'), { status: 'available', respondedAt: new Date() })));
  await t('other member cannot respond to request', () => deny(updateDoc(doc(plain, 'scheduleRequests/r1'), { status: 'available' })));
  await t('group member music2 answers own scheduleRequest (status/respondedAt)', () => allow(updateDoc(doc(music2, 'scheduleRequests/rq2'), { status: 'unavailable', respondedAt: new Date() })));
  await t('song lead answers own scheduleRequest with song', () => allow(updateDoc(doc(music, 'scheduleRequests/r1'), { status: 'available', respondedAt: new Date(), song: 'Amazing Grace' })));
  await t('assignee cannot set invalid status on own request', () => deny(updateDoc(doc(music, 'scheduleRequests/r1'), { status: 'maybe' })));
  await t('assignee cannot change assignedUids on own request', () => deny(updateDoc(doc(music2, 'scheduleRequests/rq2'), { status: 'available', assignedUids: ['music2', 'nursery'] })));
  await t('assignee cannot change eventId on own request', () => deny(updateDoc(doc(music2, 'scheduleRequests/rq2'), { status: 'available', eventId: 'sched' })));
  await t('unapproved user cannot answer a request assigned to them', () => deny(updateDoc(doc(unappr, 'scheduleRequests/rqU'), { status: 'available' })));
  await t('assignedUids member cannot answer another member\'s request', () => deny(updateDoc(doc(music2, 'scheduleRequests/r1'), { status: 'available' })));
  await t('assignee cannot reassign request', () => deny(updateDoc(doc(music, 'scheduleRequests/r1'), { assignedToUid: 'nursery' })));
  await t('member cannot create request', () => deny(addDoc(collection(music, 'scheduleRequests'), { assignedToUid: 'nursery', createdByUid: 'music', status: 'pending' })));
  await t('music leader creates request with ministry', () => allow(addDoc(collection(leader, 'scheduleRequests'), { assignedToUid: 'music', createdByUid: 'leader', status: 'pending', ministry: 'Music Ministry' })));

  console.log('\n== scheduleRequests: leadership scoped to own ministry (decision 1)');
  await t('[scope] music leader lists Music requests (ministry==Music Ministry)', () => allow(getDocs(query(collection(leader, 'scheduleRequests'), where('ministry', '==', 'Music Ministry')))));
  await t('[scope] music leader lists requests they created (createdByUid==me)', () => allow(getDocs(query(collection(leader, 'scheduleRequests'), where('createdByUid', '==', 'leader')))));
  await t('[scope] music leader cannot list all requests (includes other ministries)', () => deny(getDocs(collection(leader, 'scheduleRequests'))));
  await t('[scope] music leader cannot read a Nursery request', () => deny(getDoc(doc(leader, 'scheduleRequests/rqN'))));
  await t('[scope] nursery leader reads a Nursery request', () => allow(getDoc(doc(nurlead, 'scheduleRequests/rqN'))));
  await t('[scope] music leader creates Music request', () => allow(addDoc(collection(leader, 'scheduleRequests'), { assignedToUid: 'music', createdByUid: 'leader', status: 'pending', ministry: 'Music Ministry' })));
  await t('[scope] music leader cannot create Nursery request', () => deny(addDoc(collection(leader, 'scheduleRequests'), { assignedToUid: 'nursery', createdByUid: 'leader', status: 'pending', ministry: 'Nursery' })));
  await t('[scope] leader cannot create request without ministry', () => deny(addDoc(collection(leader, 'scheduleRequests'), { assignedToUid: 'music', createdByUid: 'leader', status: 'pending' })));
  await t('[scope] music leader updates Music request', () => allow(updateDoc(doc(leader, 'scheduleRequests/r1'), { status: 'pending' })));
  await t('[scope] nursery leader cannot update Music request', () => deny(updateDoc(doc(nurlead, 'scheduleRequests/r1'), { status: 'pending' })));
  await t('[scope] music leader cannot move a request to Nursery', () => deny(updateDoc(doc(leader, 'scheduleRequests/r1'), { ministry: 'Nursery' })));
  await t('[scope] nursery leader cannot update Music request status of assignee', () => deny(updateDoc(doc(nurlead, 'scheduleRequests/rq2'), { respondedAt: new Date() })));
  await t('[scope] nursery leader deletes Nursery request', () => allow(deleteDoc(doc(nurlead, 'scheduleRequests/rqN'))));
  await t('[scope] music leader cannot delete Nursery request', () => deny(deleteDoc(doc(leader, 'scheduleRequests/rqN2'))));
  await t('[scope] admin lists all requests', () => allow(getDocs(collection(admin, 'scheduleRequests'))));
  await t('[scope] admin deletes request with no ministry', () => allow(deleteDoc(doc(admin, 'scheduleRequests/rqNoMin'))));
  await t('[scope] leader cannot delete request with no ministry', () => deny(deleteDoc(doc(leader, 'scheduleRequests/rqNoMin'))));

  console.log('\n== Songs (decision c)');
  await t('[songs] member updates own songs', () => allow(updateDoc(doc(music, 'users/music'), { songs: ['Amazing Grace'] })));
  await t('[songs] member cannot edit another member songs', () => deny(updateDoc(doc(music2, 'users/music'), { songs: ['X'] })));
  await t('[songs] music leader adds songs to another member profile', () => allow(updateDoc(doc(leader, 'users/nursery'), { songs: ['How Great Thou Art'] })));
  await t('[songs] admin edits another member songs', () => allow(updateDoc(doc(admin, 'users/nursery'), { songs: ['It Is Well'] })));
  await t('[songs] nursery leader cannot edit another member songs', () => deny(updateDoc(doc(nurlead, 'users/music'), { songs: ['X'] })));
  await t('[songs] soul winning leader cannot edit another member songs', () => deny(updateDoc(doc(swlead, 'users/music'), { songs: ['X'] })));
  await t('[songs] leader-role Music member who does not lead Music cannot edit others songs', () => deny(updateDoc(doc(musicrole, 'users/music'), { songs: ['X'] })));
  await t('[songs] music leader updates songs on a musicGroups doc (any group)', () => allow(updateDoc(doc(leader, 'musicGroups/g1'), { songs: ['Amazing Grace'] })));
  await t('[songs] nursery leader cannot write musicGroups songs', () => deny(updateDoc(doc(nurlead, 'musicGroups/g1'), { songs: ['X'] })));
  await t('[songs] leader-role Music member who does not lead Music cannot write musicGroups', () => deny(setDoc(doc(musicrole, 'musicGroups/g3'), { name: 'X' })));
  await t('[songs] member cannot write musicGroups songs', () => deny(updateDoc(doc(music, 'musicGroups/g1'), { songs: ['X'] })));
  await t('[songs] music leader cannot change other profile fields via songs mirror', () => deny(updateDoc(doc(leader, 'users/nursery'), { songs: ['X'], phone: '1' })));

  console.log('\n== Pending avatars (decision d)');
  await t('[avatar] pending user cannot set own photoURL', () => deny(updateDoc(doc(unappr, 'users/unappr'), { photoURL: 'https://x/a.jpg' })));
  await t('[avatar] pending user cannot set own photoPath/photoUpdatedAt', () => deny(updateDoc(doc(pend2, 'users/pend2'), { photoPath: 'profile-pics/pend2/avatar.jpg', photoUpdatedAt: new Date() })));
  await t('[avatar] pending user can still edit own name', () => allow(updateDoc(doc(pend2, 'users/pend2'), { name: 'Pending Two' })));
  await t('[avatar] new signup cannot create profile with photoURL', () => deny(setDoc(doc(dbOf('newuser7'), 'users/newuser7'), { name: 'N', approved: false, role: 'member', photoURL: 'https://x/a.jpg' })));
  await t('[avatar] approved member can set own photoURL', () => allow(updateDoc(doc(music, 'users/music'), { photoURL: 'https://x/a.jpg', photoPath: 'profile-pics/music/avatar.jpg', photoUpdatedAt: new Date() })));
  await t('[avatar] admin can set photoURL on pending user', () => allow(updateDoc(doc(admin, 'users/pend2'), { photoURL: 'https://x/a.jpg' })));

  console.log('\n== Direct messages / conversations / reads / fcmTokens');
  await t('participant reads conversation', () => allow(getDoc(doc(music, 'conversations/music__nursery'))));
  await t('participant lists own conversations', () => allow(getDocs(query(collection(music, 'conversations'), where('participants', 'array-contains', 'music')))));
  await t('non-participant cannot read conversation', () => deny(getDoc(doc(leader, 'conversations/music__nursery'))));
  await t('non-participant cannot list all conversations', () => deny(getDocs(collection(leader, 'conversations'))));
  await t('admin cannot read others conversation (privacy)', () => deny(getDoc(doc(admin, 'conversations/music__nursery'))));
  await t('participant reads DM messages', () => allow(getDocs(collection(nursery, 'conversations/music__nursery/messages'))));
  await t('non-participant cannot read DM messages', () => deny(getDocs(collection(leader, 'conversations/music__nursery/messages'))));
  await t('participant sends DM', () => allow(setDoc(doc(nursery, 'conversations/music__nursery/messages/d2'), { senderId: 'nursery', text: 'reply', createdAt: serverTimestamp() })));
  await t('participant cannot spoof senderId', () => deny(setDoc(doc(nursery, 'conversations/music__nursery/messages/d3'), { senderId: 'music', text: 'fake' })));
  await t('create conversation with correct id', () => allow(setDoc(doc(music, 'conversations/leader__music'), { participants: ['leader', 'music'], lastMessage: 'hi', lastSenderId: 'music', updatedAt: serverTimestamp(), lastMessageAt: serverTimestamp() })));
  await t('cannot create conversation with mismatched id', () => deny(setDoc(doc(music, 'conversations/wrongid'), { participants: ['leader', 'music'] })));
  await t('cannot create conversation one is not part of', () => deny(setDoc(doc(leader, 'conversations/music__nursery2'), { participants: ['music', 'nursery2'] })));
  await t('cannot add third participant', () => deny(updateDoc(doc(music, 'conversations/music__nursery'), { participants: ['leader', 'music', 'nursery'] })));
  await t('pending cannot start conversation', () => deny(setDoc(doc(pending, 'conversations/pending__music'), { participants: ['music', 'pending'] })));
  await t('owner writes own DM read receipt', () => allow(setDoc(doc(nursery, 'conversations/music__nursery/reads/nursery'), { uid: 'nursery', lastReadAt: new Date() })));
  await t('cannot write the other participant read receipt', () => deny(setDoc(doc(nursery, 'conversations/music__nursery/reads/music'), { uid: 'music', lastReadAt: new Date() })));
  await t('participant reads DM read receipts', () => allow(getDocs(collection(music, 'conversations/music__nursery/reads'))));
  await t('outsider cannot read DM read receipts', () => deny(getDocs(collection(leader, 'conversations/music__nursery/reads'))));
  await t('room member writes own chat read receipt', () => allow(setDoc(doc(nursery, 'chats/Nursery/reads/nursery'), { uid: 'nursery', lastReadAt: new Date() })));
  await t('room member cannot write anothers chat read receipt', () => deny(setDoc(doc(nursery, 'chats/Nursery/reads/admin'), { uid: 'admin', lastReadAt: new Date() })));
  await t('non-member cannot read chat read receipts', () => deny(getDocs(collection(music, 'chats/Nursery/reads'))));
  await t('owner writes own fcmTokens subcollection', () => allow(setDoc(doc(nursery, 'users/nursery/fcmTokens/t2'), { token: 'abc' })));
  await t('other member cannot read fcmTokens', () => deny(getDocs(collection(music, 'users/nursery/fcmTokens'))));
  await t('admin cannot read others fcmTokens', () => deny(getDocs(collection(admin, 'users/nursery/fcmTokens'))));
  await t('other member cannot write fcmTokens', () => deny(setDoc(doc(music, 'users/nursery/fcmTokens/t3'), { token: 'z' })));
  await t('owner manages own savedMusicGroups', () => allow(setDoc(doc(music, 'users/music/savedMusicGroups/s1'), { name: 'g' })));
  await t('other cannot read savedMusicGroups', () => deny(getDocs(collection(nursery, 'users/music/savedMusicGroups'))));
  // compat top-level messages
  await t('compat DM readable by participant', () => allow(getDoc(doc(nursery, 'messages/dm1'))));
  await t('compat DM NOT readable by non-participant', () => deny(getDoc(doc(leader, 'messages/dm1'))));
  await t('compat DM list by non-participant denied', () => deny(getDocs(collection(leader, 'messages'))));
  await t('compat DM query participants array-contains me allowed', () => allow(getDocs(query(collection(music, 'messages'), where('participants', 'array-contains', 'music')))));
  await t('compat DM query for someone else denied', () => deny(getDocs(query(collection(leader, 'messages'), where('participants', 'array-contains', 'music')))));
  await t('compat DM create by sender participant', () => allow(setDoc(doc(music, 'messages/dm2'), { kind: 'dm', cid: 'music__nursery', participants: ['music', 'nursery'], senderId: 'music', recipientId: 'nursery', text: 'hi', createdAt: serverTimestamp() })));
  await t('compat DM create spoofing sender denied', () => deny(setDoc(doc(nursery, 'messages/dm3'), { kind: 'dm', participants: ['music', 'nursery'], senderId: 'music', recipientId: 'nursery', text: 'hi' })));
  await t('compat DM create by outsider denied', () => deny(setDoc(doc(leader, 'messages/dm4'), { kind: 'dm', participants: ['music', 'nursery'], senderId: 'leader', recipientId: 'nursery', text: 'hi' })));

  console.log('\n== photos / musicGroups / soul winning');
  await t('member reads photos', () => allow(getDocs(collection(music, 'photos'))));
  await t('member adds own photo record', () => allow(addDoc(collection(music, 'photos'), { uploadedByUid: 'music', caption: 'c', url: 'https://x', storagePath: 'church-photos/music/b.jpg' })));
  await t('member cannot add photo as someone else', () => deny(addDoc(collection(music, 'photos'), { uploadedByUid: 'nursery', caption: 'c' })));
  await t('uploader deletes own photo record', () => allow(deleteDoc(doc(music, 'photos/p1'))));
  await t('music leader manages musicGroups', () => allow(setDoc(doc(leader, 'musicGroups/g1'), { name: 'Group', memberUids: ['music'] })));
  await t('member cannot write musicGroups', () => deny(setDoc(doc(music, 'musicGroups/g2'), { name: 'X' })));
  await t('member adds own soul winning lead', () => allow(addDoc(collection(music, 'soulWinningLeads'), { name: 'Lead', createdByUid: 'music' })));
  await t('member cannot create territory', () => deny(addDoc(collection(music, 'soulWinningTerritories'), { name: 'T' })));
  await t('soul winning leader creates territory', () => allow(addDoc(collection(swlead, 'soulWinningTerritories'), { name: 'T' })));
  await t('assigned member updates territory assignedPeople', () => allow(updateDoc(doc(nursery, 'soulWinningTerritories/terr1'), { assignedPeople: [{ uid: 'nursery', name: 'n', responseStatus: 'accepted' }] })));
  await t('assigned member cannot rename territory', () => deny(updateDoc(doc(nursery, 'soulWinningTerritories/terr1'), { name: 'hijack' })));
  await t('unassigned member cannot update territory', () => deny(updateDoc(doc(music, 'soulWinningTerritories/terr1'), { assignedPeople: [] })));
  await t('assignee responds to soul winning assignment', () => allow(updateDoc(doc(nursery, 'soulWinningAssignments/sa1'), { status: 'accepted', respondedAt: new Date() })));
  await t('other member cannot read soul winning assignment', () => deny(getDoc(doc(music, 'soulWinningAssignments/sa1'))));
  await t('unknown collection denied', () => deny(getDocs(collection(admin, 'randomCollection'))));

  console.log('\n== Storage');
  const jpg = { contentType: 'image/jpeg' };
  await t('anon cannot read profile pic', () => deny(getBytes(ref(stOf(null), 'profile-pics/music/avatar.jpg')).catch(e => { if (e.code === 'storage/object-not-found') return 'nf'; throw e; })));
  await t('approved member uploads own avatar (<=5MB jpeg)', () => allow(uploadBytes(ref(stOf('music'), 'profile-pics/music/avatar.jpg'), bytes(1024), jpg)));
  await t('[avatar] pending user cannot upload own avatar', () => deny(uploadBytes(ref(stOf('unappr'), 'profile-pics/unappr/avatar.jpg'), bytes(1024), jpg)));
  await t('[avatar] pending user cannot overwrite own avatar', () => deny(uploadBytes(ref(stOf('pend2'), 'profile-pics/pend2/avatar.jpg'), bytes(1024), jpg)));
  await t('[avatar] pending user can read own existing avatar', () => allow(getBytes(ref(stOf('unappr'), 'profile-pics/unappr/avatar.jpg')).catch(e => { if (e.code === 'storage/object-not-found') return 'nf'; throw e; })));
  await t('[avatar] admin can upload avatar for pending user', () => allow(uploadBytes(ref(stOf('admin'), 'profile-pics/unappr/avatar.jpg'), bytes(1024), jpg)));
  await t('member cannot upload avatar into another users folder', () => deny(uploadBytes(ref(stOf('nursery'), 'profile-pics/music/avatar.jpg'), bytes(1024), jpg)));
  await t('admin can upload avatar for another user', () => allow(uploadBytes(ref(stOf('admin'), 'profile-pics/nursery/avatar.jpg'), bytes(1024), jpg)));
  await t('avatar over 5MB denied', () => deny(uploadBytes(ref(stOf('music'), 'profile-pics/music/avatar.jpg'), bytes(5 * 1024 * 1024 + 1), jpg)));
  await t('avatar with non-image type denied', () => deny(uploadBytes(ref(stOf('music'), 'profile-pics/music/avatar.jpg'), bytes(100), { contentType: 'text/html' })));
  await t('avatar SVG denied', () => deny(uploadBytes(ref(stOf('music'), 'profile-pics/music/avatar.jpg'), bytes(100), { contentType: 'image/svg+xml' })));
  await t('avatar with other filename denied', () => deny(uploadBytes(ref(stOf('music'), 'profile-pics/music/other.jpg'), bytes(100), jpg)));
  await t('approved member reads profile pic', () => allow(getBytes(ref(stOf('nursery'), 'profile-pics/music/avatar.jpg'))));
  await t('member uploads church photo', () => allow(uploadBytes(ref(stOf('music'), 'church-photos/music/1.jpg'), bytes(2048), jpg)));
  await t('pending cannot upload church photo', () => deny(uploadBytes(ref(stOf('pend2'), 'church-photos/pend2/1.jpg'), bytes(2048), jpg)));
  await t('member cannot upload church photo into anothers folder', () => deny(uploadBytes(ref(stOf('nursery'), 'church-photos/music/2.jpg'), bytes(2048), jpg)));
  await t('church photo over 8MB denied', () => deny(uploadBytes(ref(stOf('music'), 'church-photos/music/big.jpg'), bytes(8 * 1024 * 1024 + 1), jpg)));
  await t('church photo non-image denied', () => deny(uploadBytes(ref(stOf('music'), 'church-photos/music/x.html'), bytes(100), { contentType: 'application/octet-stream' })));
  await t('other member cannot delete anothers church photo', () => deny(deleteObject(ref(stOf('nursery'), 'church-photos/music/1.jpg'))));
  await t('uploader deletes own church photo', () => allow(deleteObject(ref(stOf('music'), 'church-photos/music/1.jpg'))));
  await t('upload to unknown path denied', () => deny(uploadBytes(ref(stOf('admin'), 'other/x.jpg'), bytes(10), jpg)));
  await t('anon cannot list profile-pics', () => deny(listAll(ref(stOf(null), 'profile-pics'))));


  // ---- L3 (Security review, Dec 22): event field whitelist + recurrence/exceptions types ----
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'events', 'legacyExtra'), { title: 'Old', ministry: 'Music Ministry', date: '2027-01-03', createdByUid: 'leader', legacyField: 'kept' });
    await setDoc(doc(db, 'events', 'series1'), { title: 'Weekly', ministry: 'Music Ministry', date: '2027-01-03', createdByUid: 'leader', public: false,
      recurrence: { freq: 'weekly', interval: 1, byWeekday: [0], until: null, count: null }, exceptions: {}, recurEnd: null });
  });
  const base = { title: 'Practice', ministry: 'Music Ministry', date: '2027-01-03', createdByUid: 'leader' };
  const wk = { freq: 'weekly', interval: 1, byWeekday: [0, 3], until: null, count: null };
  await t('[L3] leader creates full app-shaped event (schedule + music + recurrence fields)', () => allow(addDoc(collection(leader, 'events'), { ...base,
    description: 'd', time: '19:00', createdByName: 'L', assignedToUid: 'music', assignedToName: 'm', assignedPeople: [{ uid: 'music', name: 'm' }],
    assignedUids: ['music'], assignmentStatus: 'pending', songLeadUid: 'music', songLeadName: 'm', song: 'S', groupName: 'G', musicGroupId: 'g1',
    public: true, recurrence: wk, exceptions: {}, recurEnd: null })));
  await t('[L3] leader creates monthly nthWeekday series', () => allow(addDoc(collection(leader, 'events'), { ...base,
    recurrence: { freq: 'monthly', interval: 2, monthlyMode: 'nthWeekday', nth: -1, weekday: 2, until: '2027-12-31', count: null }, exceptions: {}, recurEnd: '2027-12-31' })));
  await t('[L3] admin creates Nursery/Media/Sentry role events', () => allow(addDoc(collection(admin, 'events'), { title: 'Nursery', ministry: 'Nursery', date: '2027-01-03', createdByUid: 'admin',
    assignedToUid: 'nursery', assignedToName: 'x', assignedPeople: [{ uid: 'nursery', name: 'n', role: 'R' }], nurseryRoles: { R: { uid: 'nursery', name: 'n' } },
    mediaRoles: {}, sentryRoles: {}, assignmentStatus: 'pending', assignedUids: ['nursery'] })));
  await t('[L3] leader cannot create event with an unknown field', () => deny(addDoc(collection(leader, 'events'), { ...base, notes: 'x' })));
  await t('[L3] leader cannot add an unknown field on update', () => deny(updateDoc(doc(leader, 'events/series1'), { notes: 'x' })));
  await t('[L3] leader can still edit a legacy event that already has an unknown field', () => allow(updateDoc(doc(leader, 'events/legacyExtra'), { title: 'Old edited', legacyField: 'kept' })));
  // ---- I4 (Security review, Dec 22): updates may not change an existing unknown field ----
  await t('[I4] leader cannot change an existing unknown field on a legacy event', () => deny(updateDoc(doc(leader, 'events/legacyExtra'), { legacyField: 'changed' })));
  await t('[I4] admin cannot change an existing unknown field on a legacy event', () => deny(updateDoc(doc(admin, 'events/legacyExtra'), { legacyField: 'changed by admin' })));
  await t('[I4] leader cannot change an existing unknown field together with a known field', () => deny(updateDoc(doc(leader, 'events/legacyExtra'), { title: 'Old again', legacyField: 'other' })));
  await t('[I4] leader can rewrite an existing unknown field with its unchanged value', () => allow(updateDoc(doc(leader, 'events/legacyExtra'), { legacyField: 'kept' })));
  await t('[I4] normal app update of a legacy event (known fields only) is allowed', () => allow(updateDoc(doc(leader, 'events/legacyExtra'), { title: 'Old edited 2', time: '19:00', description: 'd', updatedByUid: 'leader' })));
  await t('[I4] normal app update of a current event (schedule + assignment fields) is allowed', () => allow(updateDoc(doc(leader, 'events/series1'), { title: 'Weekly practice', time: '18:30', assignedUids: ['music'], assignedPeople: [{ uid: 'music', name: 'm' }], assignmentStatus: 'pending', public: true })));
  await t('[I4] leader can remove an existing unknown field from a legacy event', () => allow(updateDoc(doc(leader, 'events/legacyExtra'), { legacyField: deleteField() })));
  await t('[L3] leader can save a single-occurrence exception (date/time/title/description)', () => allow(updateDoc(doc(leader, 'events/series1'), { 'exceptions.2027-01-10': { date: '2027-01-11', time: '18:00', title: 'Moved', description: 'x' } })));
  await t('[L3] leader can cancel a single occurrence', () => allow(updateDoc(doc(leader, 'events/series1'), { 'exceptions.2027-01-17': { cancelled: true } })));
  await t('[L3] leader can turn recurrence off (delete recurrence/recurEnd)', () => allow(updateDoc(doc(leader, 'events/series1'), { recurrence: deleteField(), recurEnd: deleteField(), public: true })));
  await t('[L3] recurrence must be a map', () => deny(addDoc(collection(leader, 'events'), { ...base, recurrence: 'weekly' })));
  await t('[L3] recurrence cannot contain unknown keys', () => deny(addDoc(collection(leader, 'events'), { ...base, recurrence: { ...wk, secret: 'x' } })));
  await t('[L3] recurrence freq must be daily/weekly/monthly', () => deny(addDoc(collection(leader, 'events'), { ...base, recurrence: { ...wk, freq: 'yearly' } })));
  await t('[L3] recurrence interval must be an int', () => deny(addDoc(collection(leader, 'events'), { ...base, recurrence: { ...wk, interval: 'two' } })));
  await t('[L3] recurrence byWeekday must be a list', () => deny(addDoc(collection(leader, 'events'), { ...base, recurrence: { ...wk, byWeekday: 'Sunday' } })));
  await t('[L3] recurrence until must be a string or null', () => deny(addDoc(collection(leader, 'events'), { ...base, recurrence: { ...wk, until: 20271231 } })));
  await t('[L3] exceptions must be a map', () => deny(addDoc(collection(leader, 'events'), { ...base, exceptions: ['x'] })));
  await t('[L3] recurEnd must be a string or null', () => deny(addDoc(collection(leader, 'events'), { ...base, recurEnd: 5 })));

  console.log('\n== Public events assignee exposure fix (events approved-only; Worker serves public page)');
  // pend2 is signed in but not approved (the 'pending' fixture gets approved earlier in this suite).
  await t('anon cannot read public event that carries assignees', () => deny(getDoc(doc(anon, 'events/pubAssigned'))));
  await t('anon cannot query public events that carry assignees (public==true)', () => deny(getDocs(query(collection(anon, 'events'), where('public', '==', true)))));
  await t('pending user cannot read public event that carries assignees', () => deny(getDoc(doc(pend2, 'events/pubAssigned'))));
  await t('pending user cannot read public Whole Church event', () => deny(getDoc(doc(pend2, 'events/pub'))));
  await t('pending user cannot query events where public==true', () => deny(getDocs(query(collection(pend2, 'events'), where('public', '==', true)))));
  await t('pending user cannot list events', () => deny(getDocs(collection(pend2, 'events'))));
  await t('approved member can read public event with assignees', () => allow(getDoc(doc(music, 'events/pubAssigned'))));
  await t('approved member can query events where public==true', () => allow(getDocs(query(collection(music, 'events'), where('public', '==', true)))));
  await t('approved member can list events', () => allow(getDocs(collection(music, 'events'))));
  await t('admin can read public event with assignees', () => allow(getDoc(doc(admin, 'events/pubAssigned'))));
  await t('anon cannot read any publicEvents collection (none exists; deny by default)', () => deny(getDocs(collection(anon, 'publicEvents'))));
  await t('anon cannot write events', () => deny(setDoc(doc(anon, 'events/pub'), { title: 'x', public: true })));
  await t('status rules unchanged: assignedUids member still cannot change assignmentStatus', () => deny(updateDoc(doc(music2, 'events/grp'), { assignmentStatus: 'available' })));
  await t('status rules unchanged: Music leader can change assignmentStatus on Music event', () => allow(updateDoc(doc(leader, 'events/grp'), { assignmentStatus: 'available' })));
  await t('status rules unchanged: Nursery leader cannot change assignmentStatus on Music event', () => deny(updateDoc(doc(nurlead, 'events/grp'), { assignmentStatus: 'available' })));

  console.log('\n== Push review: users/{uid}/fcmTokens approved-only writes + shape; legacy map');
  {
    const { serverTimestamp } = require('firebase/firestore');
    const tokDoc = (extra) => ({ token: 'fcm-token-abc', platform: 'Mozilla/5.0', userAgent: 'Mozilla/5.0', lastSeen: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });
    // seed an existing token doc for the pending user and one for nursery
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users/pend2/fcmTokens/old'), { token: 'pending-old' });
      await setDoc(doc(db, 'users/nursery/fcmTokens/keep'), tokDoc({}));
    });
    // pending owner
    await t('[push] pending owner cannot create own fcmTokens doc', () => deny(setDoc(doc(pend2, 'users/pend2/fcmTokens/new1'), tokDoc({}))));
    await t('[push] pending owner cannot update own existing fcmTokens doc', () => deny(updateDoc(doc(pend2, 'users/pend2/fcmTokens/old'), { lastSeen: serverTimestamp() })));
    await t('[push] pending owner can read own fcmTokens doc', () => allow(getDoc(doc(pend2, 'users/pend2/fcmTokens/old'))));
    await t('[push] pending owner can delete own fcmTokens doc', () => allow(deleteDoc(doc(pend2, 'users/pend2/fcmTokens/old'))));
    await t('[push] unapproved (suspended) owner cannot create own fcmTokens doc', () => deny(setDoc(doc(unappr, 'users/unappr/fcmTokens/new1'), tokDoc({}))));
    // approved owner
    await t('[push] approved owner can create own fcmTokens doc (client shape)', () => allow(setDoc(doc(music, 'users/music/fcmTokens/t9'), tokDoc({ createdAt: serverTimestamp() }))));
    await t('[push] approved owner can merge-update own fcmTokens doc (re-enable)', () => allow(setDoc(doc(music, 'users/music/fcmTokens/t9'), tokDoc({}), { merge: true })));
    await t('[push] approved owner can touch lastSeen only (daily refresh)', () => allow(setDoc(doc(nursery, 'users/nursery/fcmTokens/keep'), { lastSeen: serverTimestamp() }, { merge: true })));
    await t('[push] approved owner can read own fcmTokens', () => allow(getDocs(collection(nursery, 'users/nursery/fcmTokens'))));
    await t('[push] approved owner can delete own fcmTokens doc', () => allow(deleteDoc(doc(music, 'users/music/fcmTokens/t9'))));
    await t('[push] admin can write own fcmTokens doc', () => allow(setDoc(doc(admin, 'users/admin/fcmTokens/a1'), tokDoc({}))));
    // nobody else
    await t('[push] other member cannot read another user fcmTokens doc', () => deny(getDoc(doc(music, 'users/nursery/fcmTokens/keep'))));
    await t('[push] other member cannot update another user fcmTokens doc', () => deny(updateDoc(doc(music, 'users/nursery/fcmTokens/keep'), { lastSeen: serverTimestamp() })));
    await t('[push] other member cannot delete another user fcmTokens doc', () => deny(deleteDoc(doc(music, 'users/nursery/fcmTokens/keep'))));
    await t('[push] admin cannot write another user fcmTokens doc', () => deny(setDoc(doc(admin, 'users/nursery/fcmTokens/a2'), tokDoc({}))));
    await t('[push] pending user cannot read another user fcmTokens', () => deny(getDocs(collection(pend2, 'users/nursery/fcmTokens'))));
    await t('[push] anon cannot read fcmTokens', () => deny(getDocs(collection(anon, 'users/nursery/fcmTokens'))));
    await t('[push] anon cannot write fcmTokens', () => deny(setDoc(doc(anon, 'users/nursery/fcmTokens/x'), tokDoc({}))));
    // shape
    await t('[push] shape: unknown field rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s1'), tokDoc({ note: 'x' }))));
    await t('[push] shape: missing token rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s2'), { platform: 'p', lastSeen: serverTimestamp() })));
    await t('[push] shape: non-string token rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s3'), tokDoc({ token: 12345 }))));
    await t('[push] shape: empty token rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s4'), tokDoc({ token: '' }))));
    await t('[push] shape: token over 4096 chars rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s5'), tokDoc({ token: 'x'.repeat(4097) }))));
    await t('[push] shape: userAgent over 200 chars rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s6'), tokDoc({ userAgent: 'u'.repeat(201) }))));
    await t('[push] shape: platform over 120 chars rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s7'), tokDoc({ platform: 'p'.repeat(121) }))));
    await t('[push] shape: non-timestamp lastSeen rejected', () => deny(setDoc(doc(music, 'users/music/fcmTokens/s8'), tokDoc({ lastSeen: 'yesterday' }))));
    await t('[push] shape: update adding unknown field rejected', () => deny(updateDoc(doc(nursery, 'users/nursery/fcmTokens/keep'), { role: 'admin' })));
    await t('[push] shape: minimal doc with only token accepted', () => allow(setDoc(doc(music, 'users/music/fcmTokens/s9'), { token: 'only-token' })));
    // legacy map on the profile (readable by every approved member)
    await t('[push] approved owner cannot write legacy users/{uid}.fcmTokens map', () => deny(updateDoc(doc(music, 'users/music'), { fcmTokens: { a: { token: 'x' } } })));
    await t('[push] pending owner cannot write legacy users/{uid}.fcmTokens map', () => deny(updateDoc(doc(pend2, 'users/pend2'), { fcmTokens: { a: { token: 'x' } } })));
    await t('[push] approved owner can still edit own name (allowlist otherwise unchanged)', () => allow(updateDoc(doc(music, 'users/music'), { theme: 'dark' })));
  }


  console.log('\n== createdAt gap: message creates must use server time; createdAt immutable on update');
  {
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const past = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    const chat = (extra) => ({ text: 'hello', uid: 'nursery', name: 'n', isPrayer: false, ...extra });
    const dm = (extra) => ({ senderId: 'nursery', senderName: 'nursery', text: 'reply', clientId: 'c1', ...extra });
    const legacy = (extra) => ({ kind: 'dm', cid: 'music__nursery', participants: ['music', 'nursery'], senderId: 'music', recipientId: 'nursery', senderName: 'music', text: 'hi', clientId: 'c2', ...extra });
    const CHAT = 'chats/Nursery/messages';
    const DM = 'conversations/music__nursery/messages';

    // chats/{room}/messages
    await t('[createdAt] chat: create with serverTimestamp allowed', () => allow(addDoc(collection(nursery, CHAT), chat({ createdAt: serverTimestamp() }))));
    await t('[createdAt] chat: create with client future date denied', () => deny(addDoc(collection(nursery, CHAT), chat({ createdAt: future }))));
    await t('[createdAt] chat: create with client past date denied', () => deny(addDoc(collection(nursery, CHAT), chat({ createdAt: past }))));
    await t('[createdAt] chat: create with missing createdAt denied', () => deny(addDoc(collection(nursery, CHAT), chat({}))));
    await t('[createdAt] chat: create with createdAt string denied', () => deny(addDoc(collection(nursery, CHAT), chat({ createdAt: future.toISOString() }))));
    await t('[createdAt] chat: admin create with future date denied too', () => deny(addDoc(collection(admin, CHAT), { ...chat({ createdAt: future }), uid: 'admin' })));

    // conversations/{cid}/messages
    await t('[createdAt] DM: create with serverTimestamp allowed', () => allow(setDoc(doc(nursery, DM + '/ca_dm_ok'), dm({ createdAt: serverTimestamp() }))));
    await t('[createdAt] DM: create with client future date denied', () => deny(setDoc(doc(nursery, DM + '/ca_dm_fut'), dm({ createdAt: future }))));
    await t('[createdAt] DM: create with client past date denied', () => deny(setDoc(doc(nursery, DM + '/ca_dm_past'), dm({ createdAt: past }))));
    await t('[createdAt] DM: create with missing createdAt denied', () => deny(setDoc(doc(nursery, DM + '/ca_dm_none'), dm({}))));

    // top-level messages (legacy compat DMs)
    await t('[createdAt] legacy DM: create with serverTimestamp allowed', () => allow(setDoc(doc(music, 'messages/ca_lg_ok'), legacy({ createdAt: serverTimestamp() }))));
    await t('[createdAt] legacy DM: create with client future date denied', () => deny(setDoc(doc(music, 'messages/ca_lg_fut'), legacy({ createdAt: future }))));
    await t('[createdAt] legacy DM: create with client past date denied', () => deny(setDoc(doc(music, 'messages/ca_lg_past'), legacy({ createdAt: past }))));
    await t('[createdAt] legacy DM: create with missing createdAt denied', () => deny(setDoc(doc(music, 'messages/ca_lg_none'), legacy({}))));

    // updates: seed messages with a known createdAt (rules disabled)
    const seededAt = Timestamp.fromDate(past);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, CHAT, 'ca_upd_chat'), chat({ createdAt: seededAt }));
      await setDoc(doc(db, DM, 'ca_upd_dm'), dm({ createdAt: seededAt }));
      await setDoc(doc(db, 'messages', 'ca_upd_lg'), legacy({ createdAt: seededAt }));
    });
    await t('[createdAt] chat: admin update changing createdAt to now denied', () => deny(updateDoc(doc(admin, CHAT + '/ca_upd_chat'), { createdAt: serverTimestamp() })));
    await t('[createdAt] chat: admin update changing createdAt to future denied', () => deny(updateDoc(doc(admin, CHAT + '/ca_upd_chat'), { createdAt: future })));
    await t('[createdAt] chat: admin update removing createdAt denied', () => deny(updateDoc(doc(admin, CHAT + '/ca_upd_chat'), { createdAt: deleteField() })));
    await t('[createdAt] chat: admin update of text keeping createdAt allowed', () => allow(updateDoc(doc(admin, CHAT + '/ca_upd_chat'), { text: 'edited' })));
    await t('[createdAt] chat: author cannot update own message createdAt', () => deny(updateDoc(doc(nursery, CHAT + '/ca_upd_chat'), { createdAt: serverTimestamp() })));
    await t('[createdAt] DM: sender update changing createdAt denied', () => deny(updateDoc(doc(music, DM + '/ca_upd_dm'), { createdAt: serverTimestamp() })));
    await t('[createdAt] DM: admin update changing createdAt denied', () => deny(updateDoc(doc(admin, DM + '/ca_upd_dm'), { createdAt: serverTimestamp() })));
    await t('[createdAt] legacy DM: sender update changing createdAt denied', () => deny(updateDoc(doc(music, 'messages/ca_upd_lg'), { createdAt: serverTimestamp() })));
    await t('[createdAt] legacy DM: admin update changing createdAt denied', () => deny(updateDoc(doc(admin, 'messages/ca_upd_lg'), { createdAt: serverTimestamp() })));
  }

  console.log('\n== DM approved recipient: conversation and message creates require an approved recipient');
  {
    // sendDM create shape: lastSenderId == creator, both timestamps serverTimestamp().
    const conv = (a, b, extra) => ({ participants: [a, b].sort(), lastMessage: 'hi', lastSenderId: a, updatedAt: serverTimestamp(), lastMessageAt: serverTimestamp(), ...extra });
    const cidOf = (a, b) => [a, b].sort().join('__');
    const setApproved = (uid, v) => env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'users', uid), { approved: v });
    });
    const mkConv = (a, b) => env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'conversations', cidOf(a, b)), { participants: [a, b].sort(), lastMessage: 'seed' });
    });
    const dmMsg = (from) => ({ senderId: from, senderName: from, text: 'hello', clientId: 'x', createdAt: serverTimestamp() });
    const lgMsg = (from, to, extra) => ({ kind: 'dm', cid: cidOf(from, to), participants: [from, to].sort(), senderId: from, recipientId: to, text: 'hi', createdAt: serverTimestamp(), ...extra });

    // users with no approved field / approved not boolean, and a suspended user
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', 'noflag'), { name: 'noflag', role: 'member' });
      await setDoc(doc(db, 'users', 'strflag'), { name: 'strflag', approved: 'true', role: 'member' });
      await setDoc(doc(db, 'users', 'susp'), { name: 'susp', approved: true, role: 'member', leaderOf: ['LOADTEST DM Group'], ministries: [] });
      await setDoc(doc(db, 'users', 'susp2'), { name: 'susp2', approved: true, role: 'member', leaderOf: ['LOADTEST DM Group'], ministries: [] });
    });

    // conversations/{cid} create
    await t('[dm-approved] conversation create approved -> approved allowed', () => allow(setDoc(doc(music, 'conversations/' + cidOf('music', 'music2')), conv('music', 'music2'))));
    await t('[dm-approved] conversation create approved -> approved allowed (client merge set, as comms.js writes)', () => allow(setDoc(doc(nursery, 'conversations/' + cidOf('nursery', 'plain')), conv('nursery', 'plain', { lastSenderId: 'nursery', participantNames: { nursery: 'n', plain: 'p' } }), { merge: true })));
    await t('[dm-approved] conversation create approved -> pending denied', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'pend2')), conv('music', 'pend2'))));
    await t('[dm-approved] conversation create approved -> pending denied (client merge set)', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'pend2')), conv('music', 'pend2'), { merge: true })));
    await t('[dm-approved] conversation create approved -> missing user denied', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'ghost')), conv('music', 'ghost'))));
    await t('[dm-approved] conversation create approved -> approved:false denied', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'unappr')), conv('music', 'unappr'))));
    await t('[dm-approved] conversation create approved -> user without approved field denied', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'noflag')), conv('music', 'noflag'))));
    await t('[dm-approved] conversation create approved -> approved:"true" (string) denied', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'strflag')), conv('music', 'strflag'))));
    await t('[dm-approved] conversation create by pending creator denied', () => deny(setDoc(doc(pend2, 'conversations/' + cidOf('pend2', 'music')), conv('pend2', 'music'))));
    await t('[dm-approved] conversation create by admin to pending denied', () => deny(setDoc(doc(admin, 'conversations/' + cidOf('admin', 'pend2')), conv('admin', 'pend2'))));
    await t('[dm-approved] conversation create by admin to approved allowed', () => allow(setDoc(doc(admin, 'conversations/' + cidOf('admin', 'music')), conv('admin', 'music'))));
    await t('[dm-approved] existing conversation update (participants unchanged) still allowed', () => allow(setDoc(doc(music, 'conversations/music__nursery'), { lastMessage: 'again', participants: ['music', 'nursery'] }, { merge: true })));

    // conversations/{cid}/messages create
    await t('[dm-approved] DM message to approved recipient allowed', () => allow(setDoc(doc(music, 'conversations/music__nursery/messages/da_ok'), dmMsg('music'))));
    await mkConv('music', 'pend2');
    await t('[dm-approved] DM message to pending recipient denied', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'pend2') + '/messages/da_pend'), dmMsg('music'))));
    await mkConv('music', 'ghost');
    await t('[dm-approved] DM message to missing recipient denied', () => deny(setDoc(doc(music, 'conversations/' + cidOf('music', 'ghost') + '/messages/da_ghost'), dmMsg('music'))));
    await mkConv('music', 'susp');
    await t('[dm-approved] DM message to recipient before suspension allowed', () => allow(setDoc(doc(music, 'conversations/music__susp/messages/da_before'), dmMsg('music'))));
    await setApproved('susp', false);
    await t('[dm-approved] DM message to later-suspended recipient denied', () => deny(setDoc(doc(music, 'conversations/music__susp/messages/da_after'), dmMsg('music'))));
    await t('[dm-approved] suspended recipient cannot send DM message either', () => deny(setDoc(doc(dbOf('susp'), 'conversations/music__susp/messages/da_susp_send'), dmMsg('susp'))));
    await setApproved('susp', true);
    await t('[dm-approved] DM message allowed again after recipient re-approved', () => allow(setDoc(doc(music, 'conversations/music__susp/messages/da_reapproved'), dmMsg('music'))));
    await t('[dm-approved] DM message keeps createdAt check: future createdAt denied', () => deny(setDoc(doc(music, 'conversations/music__nursery/messages/da_fut'), { ...dmMsg('music'), createdAt: new Date(Date.now() + 86400000) })));
    await t('[dm-approved] DM message keeps sender check: spoofed senderId denied', () => deny(setDoc(doc(nursery, 'conversations/music__nursery/messages/da_spoof'), dmMsg('music'))));
    await t('[dm-approved] DM message keeps membership check: outsider denied', () => deny(setDoc(doc(leader, 'conversations/music__nursery/messages/da_out'), dmMsg('leader'))));

    // top-level messages/{id} (legacy compat DMs)
    await t('[dm-approved] legacy DM to approved recipient allowed', () => allow(setDoc(doc(music, 'messages/da_lg_ok'), lgMsg('music', 'nursery'))));
    await t('[dm-approved] legacy DM to pending recipient denied', () => deny(setDoc(doc(music, 'messages/da_lg_pend'), lgMsg('music', 'pend2'))));
    await t('[dm-approved] legacy DM to approved:false recipient denied', () => deny(setDoc(doc(music, 'messages/da_lg_unappr'), lgMsg('music', 'unappr'))));
    await t('[dm-approved] legacy DM to missing recipient denied', () => deny(setDoc(doc(music, 'messages/da_lg_ghost'), lgMsg('music', 'ghost'))));
    await t('[dm-approved] legacy DM by pending sender denied', () => deny(setDoc(doc(pend2, 'messages/da_lg_pendsender'), lgMsg('pend2', 'music'))));
    await setApproved('susp2', false);
    await t('[dm-approved] legacy DM to later-suspended recipient denied', () => deny(setDoc(doc(music, 'messages/da_lg_susp'), lgMsg('music', 'susp2'))));
    await t('[dm-approved] legacy DM keeps recipient check: recipientId not the other participant denied', () => deny(setDoc(doc(music, 'messages/da_lg_badrcpt'), lgMsg('music', 'nursery', { recipientId: 'leader' }))));
    await t('[dm-approved] legacy DM keeps createdAt check: missing createdAt denied', () => deny(setDoc(doc(music, 'messages/da_lg_noca'), (() => { const d = lgMsg('music', 'nursery'); delete d.createdAt; return d; })())));
  }

  console.log('\n== DM approved recipient (Low): conversation updates re-check the other participant');
  {
    const setApproved = (uid, v) => env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'users', uid), { approved: v });
    });
    // Existing conversations (seeded with rules disabled) with recipients in each state.
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const other of ['pend2', 'susp2', 'ghost', 'strflag', 'noflag', 'admin', 'nursery']) {
        const parts = ['music', other].sort();
        await setDoc(doc(db, 'conversations', parts.join('__')), { participants: parts, lastMessage: 'seed', lastSenderId: other });
      }
      const ap = ['admin', 'pend2'].sort();
      await setDoc(doc(db, 'conversations', ap.join('__')), { participants: ap, lastMessage: 'seed' });
    });
    await setApproved('susp2', false);
    // The merge set comms.js sendDM writes on an existing conversation.
    const preview = (from, to, text) => ({ participants: [from, to].sort(), updatedAt: serverTimestamp(), lastMessage: text, lastSenderId: from, lastMessageAt: serverTimestamp(), participantNames: { [from]: from, [to]: to } });
    const path = (a, b) => 'conversations/' + [a, b].sort().join('__');

    await t('[dm-update] preview update with approved other participant allowed (client merge set)', () => allow(setDoc(doc(music, path('music', 'nursery')), preview('music', 'nursery', 'hi again'), { merge: true })));
    await t('[dm-update] preview update by the other approved participant allowed', () => allow(setDoc(doc(nursery, path('music', 'nursery')), preview('nursery', 'music', 'reply'), { merge: true })));
    await t('[dm-update] preview update with pending other participant denied', () => deny(setDoc(doc(music, path('music', 'pend2')), preview('music', 'pend2', 'changed'), { merge: true })));
    await t('[dm-update] preview update with later-suspended other participant denied', () => deny(setDoc(doc(music, path('music', 'susp2')), preview('music', 'susp2', 'changed'), { merge: true })));
    await t('[dm-update] preview update with missing other participant denied', () => deny(setDoc(doc(music, path('music', 'ghost')), preview('music', 'ghost', 'changed'), { merge: true })));
    await t('[dm-update] preview update with approved:"true" (string) other participant denied', () => deny(setDoc(doc(music, path('music', 'strflag')), preview('music', 'strflag', 'changed'), { merge: true })));
    await t('[dm-update] preview update with other participant lacking approved field denied', () => deny(setDoc(doc(music, path('music', 'noflag')), preview('music', 'noflag', 'changed'), { merge: true })));
    await t('[dm-update] plain updateDoc of lastMessage with suspended other participant denied', () => deny(updateDoc(doc(music, path('music', 'susp2')), { lastMessage: 'changed' })));
    await t('[dm-update] suspended participant cannot update the conversation either', () => deny(setDoc(doc(dbOf('susp2'), path('music', 'susp2')), preview('susp2', 'music', 'changed'), { merge: true })));
    // read markers live in conversations/{cid}/reads/{uid}, not on the conversation doc
    await t('[dm-update] approved reader can still mark a thread with a suspended sender as read', () => allow(setDoc(doc(music, path('music', 'susp2') + '/reads/music'), { uid: 'music', lastReadAt: serverTimestamp() }, { merge: true })));
    await t('[dm-update] approved reader can still read receipts in a thread with a suspended sender', () => allow(getDocs(collection(music, path('music', 'susp2') + '/reads'))));
    await t('[dm-update] approved participant can still read a conversation with a suspended other participant', () => allow(getDoc(doc(music, path('music', 'susp2')))));
    await setApproved('susp2', true);
    await t('[dm-update] preview update allowed again after other participant re-approved', () => allow(setDoc(doc(music, path('music', 'susp2')), preview('music', 'susp2', 'back'), { merge: true })));
    // admin behaviour
    await t('[dm-update] admin participant preview update with approved other participant allowed', () => allow(setDoc(doc(admin, path('admin', 'music')), preview('admin', 'music', 'admin hi'), { merge: true })));
    await setApproved('pend2', false);
    await t('[dm-update] admin participant preview update with pending other participant denied', () => deny(setDoc(doc(admin, path('admin', 'pend2')), preview('admin', 'pend2', 'changed'), { merge: true })));
    await t('[dm-update] non-participant admin cannot update a conversation', () => deny(updateDoc(doc(admin, path('music', 'nursery')), { lastMessage: 'admin edit' })));
    await t('[dm-update] admin can still delete a conversation with a suspended participant', async () => {
      await setApproved('susp2', false);
      await allow(deleteDoc(doc(admin, path('music', 'susp2'))));
      await setApproved('susp2', true);
    });
    // unchanged checks
    await t('[dm-update] participants still cannot change on update', () => deny(updateDoc(doc(music, path('music', 'nursery')), { participants: ['leader', 'music', 'nursery'] })));
    await t('[dm-update] outsider still cannot update a conversation', () => deny(updateDoc(doc(leader, path('music', 'nursery')), { lastMessage: 'outsider' })));
  }

  console.log('\n== D-6 (Low): conversation updates limited to the preview fields clients write');
  {
    const CID = 'music__nursery';
    const P = 'conversations/' + CID;
    const seedConv = (extra) => env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), P), {
        participants: ['music', 'nursery'], lastMessage: 'seed', lastSenderId: 'nursery',
        lastMessageAt: Timestamp.fromMillis(5000), updatedAt: Timestamp.fromMillis(5000),
        participantNames: { music: 'music', nursery: 'nursery' }, ...(extra || {}),
      });
    });
    // Exactly what comms.js sendDM writes on an existing conversation (merge set).
    const sendPreview = (from, to, text) => ({
      participants: [from, to].sort(), updatedAt: serverTimestamp(), lastMessage: text,
      lastSenderId: from, lastMessageAt: serverTimestamp(), participantNames: { [from]: from, [to]: to },
    });
    const past = Timestamp.fromMillis(2000);

    // allowed: real client flows
    await seedConv();
    await t('[dm-conv-fields] sendDM preview merge set by music allowed', () => allow(setDoc(doc(music, P), sendPreview('music', 'nursery', 'hello'), { merge: true })));
    await t('[dm-conv-fields] sendDM preview merge set by nursery allowed', () => allow(setDoc(doc(nursery, P), sendPreview('nursery', 'music', 'reply'), { merge: true })));
    await seedConv();
    await t('[dm-conv-fields] sendDM preview merge set without participantNames allowed', () => allow(setDoc(doc(music, P), { participants: ['music', 'nursery'], updatedAt: serverTimestamp(), lastMessage: 'no names', lastSenderId: 'music', lastMessageAt: serverTimestamp() }, { merge: true })));
    await seedConv({ lastMessage: 'LOADTEST second', lastSenderId: 'music' });
    await t('[dm-conv-fields] #59 unsend: sender moves preview back to the other participant\'s message allowed', () => allow(updateDoc(doc(music, P), { lastMessage: 'LOADTEST reply', lastSenderId: 'nursery', lastMessageAt: past })));
    await seedConv({ lastMessage: 'LOADTEST second', lastSenderId: 'music' });
    await t('[dm-conv-fields] #59 unsend: other participant moves preview back to their own message allowed', () => allow(updateDoc(doc(nursery, P), { lastMessage: 'LOADTEST reply', lastSenderId: 'nursery', lastMessageAt: past })));
    await seedConv();
    await t('[dm-conv-fields] #59 unsend: preview cleared (\'\', \'\', null) when no messages remain allowed', () => allow(updateDoc(doc(music, P), { lastMessage: '', lastSenderId: '', lastMessageAt: null })));
    await seedConv();
    await t('[dm-conv-fields] lastMessage of exactly 200 chars allowed', () => allow(setDoc(doc(music, P), sendPreview('music', 'nursery', 'x'.repeat(200)), { merge: true })));
    await seedConv();
    await t('[dm-conv-fields] update that changes nothing allowed', () => allow(updateDoc(doc(music, P), { lastMessage: 'seed' })));

    // denied: extra or non-allowlisted fields
    await seedConv();
    await t('[dm-conv-fields] extra arbitrary field denied', () => deny(setDoc(doc(music, P), { ...sendPreview('music', 'nursery', 'hi'), extra: 'x' }, { merge: true })));
    await t('[dm-conv-fields] adding createdAt denied', () => deny(updateDoc(doc(music, P), { createdAt: serverTimestamp() })));
    await seedConv({ createdAt: Timestamp.fromMillis(1000) });
    await t('[dm-conv-fields] changing existing createdAt denied', () => deny(updateDoc(doc(music, P), { createdAt: serverTimestamp() })));
    await t('[dm-conv-fields] removing existing createdAt denied', () => deny(updateDoc(doc(music, P), { createdAt: deleteField() })));
    await seedConv();
    await t('[dm-conv-fields] extra field alongside a valid preview update denied', () => deny(updateDoc(doc(music, P), { lastMessage: 'hi', pinned: true })));
    await t('[dm-conv-fields] removing participantNames denied (not written by clients)', () => deny(updateDoc(doc(music, P), { participantNames: deleteField() })));

    // denied: lastSenderId
    await seedConv();
    await t('[dm-conv-fields] lastSenderId set to an outsider uid denied', () => deny(updateDoc(doc(music, P), { lastSenderId: 'leader' })));
    await t('[dm-conv-fields] lastSenderId set to a non-string denied', () => deny(updateDoc(doc(music, P), { lastSenderId: 42 })));
    // Not the strict "lastSenderId == caller" rule: #59 unsend legitimately writes the other
    // participant's uid, so a participant can attribute the preview to the other person (Low, documented).
    await t('[dm-conv-fields] lastSenderId set to the other participant allowed (needed by #59 unsend)', () => allow(updateDoc(doc(music, P), { lastMessage: 'spoof', lastSenderId: 'nursery' })));

    // denied: lastMessage
    await seedConv();
    await t('[dm-conv-fields] lastMessage over 200 chars denied', () => deny(updateDoc(doc(music, P), { lastMessage: 'x'.repeat(201) })));
    await t('[dm-conv-fields] lastMessage non-string (number) denied', () => deny(updateDoc(doc(music, P), { lastMessage: 123 })));
    await t('[dm-conv-fields] lastMessage null denied', () => deny(updateDoc(doc(music, P), { lastMessage: null })));
    await t('[dm-conv-fields] lastMessage list denied', () => deny(updateDoc(doc(music, P), { lastMessage: ['a'] })));

    // denied: timestamps
    await seedConv();
    await t('[dm-conv-fields] lastMessageAt non-timestamp (string) denied', () => deny(updateDoc(doc(music, P), { lastMessageAt: 'yesterday' })));
    await t('[dm-conv-fields] lastMessageAt non-timestamp (number) denied', () => deny(updateDoc(doc(music, P), { lastMessageAt: 12345 })));
    await t('[dm-conv-fields] lastMessageAt in the future denied', () => deny(updateDoc(doc(music, P), { lastMessageAt: Timestamp.fromMillis(Date.now() + 86400000) })));
    await t('[dm-conv-fields] updatedAt client past date denied', () => deny(updateDoc(doc(music, P), { updatedAt: past })));
    await t('[dm-conv-fields] updatedAt non-timestamp denied', () => deny(updateDoc(doc(music, P), { updatedAt: 'now' })));
    await t('[dm-conv-fields] updatedAt removed denied', () => deny(updateDoc(doc(music, P), { updatedAt: deleteField() })));
    await t('[dm-conv-fields] sendDM-style merge set with client updatedAt denied', () => deny(setDoc(doc(music, P), { ...sendPreview('music', 'nursery', 'hi'), updatedAt: past }, { merge: true })));

    // denied: participantNames
    await seedConv();
    await t('[dm-conv-fields] participantNames non-map denied', () => deny(updateDoc(doc(music, P), { participantNames: 'music, nursery' })));
    await t('[dm-conv-fields] participantNames with an outsider key denied', () => deny(updateDoc(doc(music, P), { participantNames: { music: 'm', leader: 'l' } })));
    await t('[dm-conv-fields] participantNames with more than 2 entries denied', () => deny(updateDoc(doc(music, P), { participantNames: { music: 'm', nursery: 'n', leader: 'l' } })));

    // unchanged: participants, approval, outsider
    await seedConv();
    await t('[dm-conv-fields] participants still cannot change', () => deny(updateDoc(doc(music, P), { participants: ['leader', 'music'] })));
    await t('[dm-conv-fields] outsider still cannot update preview fields', () => deny(updateDoc(doc(leader, P), { lastMessage: 'outsider' })));
    await t('[dm-conv-fields] non-participant admin still cannot update preview fields', () => deny(updateDoc(doc(admin, P), { lastMessage: 'admin' })));
    await env.withSecurityRulesDisabled(async (ctx) => { await updateDoc(doc(ctx.firestore(), 'users', 'nursery'), { approved: false }); });
    await t('[dm-conv-fields] valid preview update still denied when other participant suspended', () => deny(setDoc(doc(music, P), sendPreview('music', 'nursery', 'hi'), { merge: true })));
    await env.withSecurityRulesDisabled(async (ctx) => { await updateDoc(doc(ctx.firestore(), 'users', 'nursery'), { approved: true }); });
    await t('[dm-conv-fields] valid preview update allowed again after re-approval', () => allow(setDoc(doc(music, P), sendPreview('music', 'nursery', 'hi'), { merge: true })));
  }

  console.log('\n== D-6 follow-up (Low): conversation creates limited to the fields sendDM writes');
  {
    const cidOf = (a, b) => [a, b].sort().join('__');
    const P = (a, b) => 'conversations/' + cidOf(a, b);
    // Each case uses a fresh conversation id, so the write is a create and not an update.
    const fresh = (a, b) => env.withSecurityRulesDisabled(async (ctx) => { await deleteDoc(doc(ctx.firestore(), P(a, b))); });
    // Exactly what comms.js sendDM writes when the conversation does not exist yet.
    const sendCreate = (from, to, extra) => ({
      participants: [from, to].sort(), updatedAt: serverTimestamp(), lastMessage: 'first message',
      lastSenderId: from, lastMessageAt: serverTimestamp(), ...(extra || {}),
    });
    const without = (d, k) => { const c = { ...d }; delete c[k]; return c; };
    const past = Timestamp.fromMillis(2000);
    const future = Timestamp.fromMillis(Date.now() + 86400000);
    const create = async (name, db, a, b, data, expectAllow, merge = true) => {
      await fresh(a, b);
      await t(name, () => (expectAllow ? allow : deny)(setDoc(doc(db, P(a, b)), data, merge ? { merge: true } : {})));
    };

    // allowed
    await create('[dm-conv-create] sendDM create (merge set, with participantNames) allowed', music, 'music', 'swlead', sendCreate('music', 'swlead', { participantNames: { music: 'music', swlead: 'sw' } }), true);
    await create('[dm-conv-create] sendDM create (merge set, without participantNames) allowed', swlead, 'swlead', 'nursery', sendCreate('swlead', 'nursery'), true);
    await create('[dm-conv-create] sendDM create as plain set allowed', nursery, 'nursery', 'leader', sendCreate('nursery', 'leader', { participantNames: { nursery: 'n', leader: 'l' } }), true, false);
    await create('[dm-conv-create] lastMessage of exactly 200 chars allowed', music, 'music', 'nurlead', sendCreate('music', 'nurlead', { lastMessage: 'x'.repeat(200) }), true);
    await create('[dm-conv-create] admin participant sendDM create allowed', admin, 'admin', 'plain', sendCreate('admin', 'plain', { participantNames: { admin: 'a', plain: 'p' } }), true);

    // denied: extra fields
    await create('[dm-conv-create] extra arbitrary field denied', music, 'music', 'claimadm', sendCreate('music', 'claimadm', { extra: 'x' }), false);
    await create('[dm-conv-create] createdAt field denied', music, 'music', 'musicrole', sendCreate('music', 'musicrole', { createdAt: serverTimestamp() }), false);

    // denied: lastSenderId
    await create('[dm-conv-create] lastSenderId set to the other participant denied', music, 'music', 'swlead', sendCreate('music', 'swlead', { lastSenderId: 'swlead' }), false);
    await create('[dm-conv-create] lastSenderId set to an outsider uid denied', music, 'music', 'plain', sendCreate('music', 'plain', { lastSenderId: 'leader' }), false);
    await create('[dm-conv-create] lastSenderId empty string denied', music, 'music', 'nurlead', sendCreate('music', 'nurlead', { lastSenderId: '' }), false);
    await create('[dm-conv-create] lastSenderId missing denied', nursery, 'nursery', 'music2', without(sendCreate('nursery', 'music2'), 'lastSenderId'), false);
    await create('[dm-conv-create] lastSenderId non-string denied', nursery, 'nursery', 'plain', sendCreate('nursery', 'plain', { lastSenderId: 7 }), false);

    // denied: lastMessage
    await create('[dm-conv-create] lastMessage over 200 chars denied', music, 'music', 'swlead', sendCreate('music', 'swlead', { lastMessage: 'x'.repeat(201) }), false);
    await create('[dm-conv-create] lastMessage non-string denied', leader, 'leader', 'swlead', sendCreate('leader', 'swlead', { lastMessage: 5 }), false);
    await create('[dm-conv-create] lastMessage null denied', leader, 'leader', 'nursery', sendCreate('leader', 'nursery', { lastMessage: null }), false);
    await create('[dm-conv-create] lastMessage missing denied', leader, 'leader', 'music2', without(sendCreate('leader', 'music2'), 'lastMessage'), false);

    // denied: timestamps
    await create('[dm-conv-create] lastMessageAt client past date denied', swlead, 'swlead', 'music2', sendCreate('swlead', 'music2', { lastMessageAt: past }), false);
    await create('[dm-conv-create] lastMessageAt future date denied', swlead, 'swlead', 'plain', sendCreate('swlead', 'plain', { lastMessageAt: future }), false);
    await create('[dm-conv-create] lastMessageAt null denied', swlead, 'swlead', 'leader', sendCreate('swlead', 'leader', { lastMessageAt: null }), false);
    await create('[dm-conv-create] lastMessageAt missing denied', swlead, 'swlead', 'admin', without(sendCreate('swlead', 'admin'), 'lastMessageAt'), false);
    await create('[dm-conv-create] updatedAt client past date denied', nursery, 'nursery', 'admin', sendCreate('nursery', 'admin', { updatedAt: past }), false);
    await create('[dm-conv-create] updatedAt non-timestamp denied', music2, 'music2', 'plain', sendCreate('music2', 'plain', { updatedAt: 'now' }), false);
    await create('[dm-conv-create] updatedAt missing denied', music2, 'music2', 'leader', without(sendCreate('music2', 'leader'), 'updatedAt'), false);

    // denied: participantNames
    await create('[dm-conv-create] participantNames non-map denied', music, 'music', 'admin', sendCreate('music', 'admin', { participantNames: ['music', 'admin'] }), false);
    await create('[dm-conv-create] participantNames with an outsider key denied', leader, 'leader', 'admin', sendCreate('leader', 'admin', { participantNames: { leader: 'l', plain: 'p' } }), false);
    await create('[dm-conv-create] participantNames with more than 2 entries denied', admin, 'admin', 'leader', sendCreate('admin', 'leader', { participantNames: { admin: 'a', leader: 'l', music: 'm' } }), false);

    // unchanged: approval, shape, outsider
    await create('[dm-conv-create] sendDM create to pending recipient still denied', music, 'music', 'pend2', sendCreate('music', 'pend2'), false);
    await create('[dm-conv-create] sendDM create by pending creator still denied', pend2, 'pend2', 'nursery', sendCreate('pend2', 'nursery'), false);
    await fresh('music', 'swlead');
    await t('[dm-conv-create] sendDM create with mismatched id still denied', () => deny(setDoc(doc(music, 'conversations/dcc_wrongid'), sendCreate('music', 'swlead'), { merge: true })));
    await create('[dm-conv-create] sendDM create by non-participant still denied', leader, 'music', 'plain', { ...sendCreate('leader', 'plain'), participants: ['music', 'plain'].sort() }, false);
    await fresh('music', 'swlead');
    await t('[dm-conv-create] signed-out sendDM create denied', () => deny(setDoc(doc(dbOf(null), P('music', 'swlead')), sendCreate('music', 'swlead'), { merge: true })));
  }

  console.log('\n== D-7: DM message create field allowlist and type/size limits');
  {
    const DM = 'conversations/music__nursery/messages/';
    // Exactly what comms.js sendDM writes to conversations/{cid}/messages/{clientId}.
    const real = (extra) => ({ senderId: 'music', senderName: 'music', text: 'hello there', clientId: 'cf7abc123', createdAt: serverTimestamp(), ...extra });
    // Exactly what the compat branch of sendDM writes to messages/{clientId}.
    const realLg = (extra) => ({ kind: 'dm', cid: 'music__nursery', participants: ['music', 'nursery'], senderId: 'music', recipientId: 'nursery', senderName: 'music', text: 'hi', clientId: 'cf7abc124', createdAt: serverTimestamp(), ...extra });
    const without = (d, k) => { const c = { ...d }; delete c[k]; return c; };

    // conversations/{cid}/messages
    await t('[dm-msg-fields] real sendDM message shape allowed', () => allow(setDoc(doc(music, DM + 'df_real'), real())));
    await t('[dm-msg-fields] real shape with empty senderName allowed', () => allow(setDoc(doc(music, DM + 'df_emptyname'), real({ senderName: '' }))));
    await t('[dm-msg-fields] minimal shape (senderId, text, createdAt) allowed', () => allow(setDoc(doc(nursery, DM + 'df_min'), { senderId: 'nursery', text: 'reply', createdAt: serverTimestamp() })));
    await t('[dm-msg-fields] text of exactly 4000 chars allowed', () => allow(setDoc(doc(music, DM + 'df_4000'), real({ text: 'x'.repeat(4000) }))));
    await t('[dm-msg-fields] extra field denied', () => deny(setDoc(doc(music, DM + 'df_extra'), real({ admin: true }))));
    await t('[dm-msg-fields] extra large payload field denied', () => deny(setDoc(doc(music, DM + 'df_blob'), real({ blob: 'x'.repeat(50000) }))));
    await t('[dm-msg-fields] conversation preview fields on a message denied', () => deny(setDoc(doc(music, DM + 'df_convfields'), real({ participants: ['music', 'nursery'] }))));
    await t('[dm-msg-fields] empty text denied', () => deny(setDoc(doc(music, DM + 'df_empty'), real({ text: '' }))));
    await t('[dm-msg-fields] text over 4000 chars denied', () => deny(setDoc(doc(music, DM + 'df_long'), real({ text: 'x'.repeat(4001) }))));
    await t('[dm-msg-fields] non-string text denied', () => deny(setDoc(doc(music, DM + 'df_numtext'), real({ text: 12345 }))));
    await t('[dm-msg-fields] missing text denied', () => deny(setDoc(doc(music, DM + 'df_notext'), without(real(), 'text'))));
    await t('[dm-msg-fields] wrong senderId denied', () => deny(setDoc(doc(nursery, DM + 'df_spoof'), real({ senderId: 'music' }))));
    await t('[dm-msg-fields] future createdAt denied', () => deny(setDoc(doc(music, DM + 'df_fut'), real({ createdAt: new Date(Date.now() + 86400000) }))));
    await t('[dm-msg-fields] missing createdAt denied', () => deny(setDoc(doc(music, DM + 'df_noca'), without(real(), 'createdAt'))));
    await t('[dm-msg-fields] non-string senderName denied', () => deny(setDoc(doc(music, DM + 'df_name_num'), real({ senderName: 42 }))));
    await t('[dm-msg-fields] senderName over 200 chars denied', () => deny(setDoc(doc(music, DM + 'df_name_long'), real({ senderName: 'n'.repeat(201) }))));
    await t('[dm-msg-fields] non-string clientId denied', () => deny(setDoc(doc(music, DM + 'df_cid_num'), real({ clientId: { a: 1 } }))));
    await t('[dm-msg-fields] clientId over 128 chars denied', () => deny(setDoc(doc(music, DM + 'df_cid_long'), real({ clientId: 'c'.repeat(129) }))));
    await t('[dm-msg-fields] update still denied (messages cannot be edited)', () => deny(updateDoc(doc(music, DM + 'df_real'), { text: 'edited' })));
    await t('[dm-msg-fields] #59 unsend: sender can still delete own message', () => allow(deleteDoc(doc(music, DM + 'df_real'))));
    await t('[dm-msg-fields] recipient still cannot delete the sender\'s message', () => deny(deleteDoc(doc(nursery, DM + 'df_4000'))));

    // legacy top-level messages/{id}
    await t('[dm-msg-fields] legacy: real compat sendDM shape allowed', () => allow(setDoc(doc(music, 'messages/df_lg_real'), realLg())));
    await t('[dm-msg-fields] legacy: compat shape with loadtest marker allowed', () => allow(setDoc(doc(music, 'messages/df_lg_load'), realLg({ loadtest: 'LOADTEST-feat' }))));
    await t('[dm-msg-fields] legacy: extra field denied', () => deny(setDoc(doc(music, 'messages/df_lg_extra'), realLg({ admin: true }))));
    await t('[dm-msg-fields] legacy: empty text denied', () => deny(setDoc(doc(music, 'messages/df_lg_empty'), realLg({ text: '' }))));
    await t('[dm-msg-fields] legacy: text over 4000 chars denied', () => deny(setDoc(doc(music, 'messages/df_lg_long'), realLg({ text: 'x'.repeat(4001) }))));
    await t('[dm-msg-fields] legacy: non-string text denied', () => deny(setDoc(doc(music, 'messages/df_lg_num'), realLg({ text: ['hi'] }))));
    await t('[dm-msg-fields] legacy: wrong senderId denied', () => deny(setDoc(doc(nursery, 'messages/df_lg_spoof'), realLg({ senderId: 'music' }))));
    await t('[dm-msg-fields] legacy: future createdAt denied', () => deny(setDoc(doc(music, 'messages/df_lg_fut'), realLg({ createdAt: new Date(Date.now() + 86400000) }))));
    await t('[dm-msg-fields] legacy: non-string senderName denied', () => deny(setDoc(doc(music, 'messages/df_lg_name'), realLg({ senderName: false }))));
    await t('[dm-msg-fields] legacy: non-string loadtest denied', () => deny(setDoc(doc(music, 'messages/df_lg_load_num'), realLg({ loadtest: 1 }))));
    await t('[dm-msg-fields] legacy: cid over 300 chars denied', () => deny(setDoc(doc(music, 'messages/df_lg_cid'), realLg({ cid: 'c'.repeat(301) }))));
    await t('[dm-msg-fields] legacy: update still denied', () => deny(updateDoc(doc(music, 'messages/df_lg_real'), { text: 'edited' })));
  }

  const pass = results.filter(r => r.ok).length, fail = results.length - pass;
  console.log('\nTOTAL', results.length, 'PASS', pass, 'FAIL', fail);
  fs.writeFileSync('test-results.json', JSON.stringify({ total: results.length, pass, fail, results }, null, 1));
  await env.cleanup();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
