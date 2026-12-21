// Emulator rules tests for the TBC-APP draft rules. Project: demo-tbc (never the live project).
const fs = require('fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } =
  require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where, addDoc } =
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
  claimadm: { approved: true,  role: 'member', leaderOf: [], ministries: [] }, // admin only via claim
  leader:   { approved: true,  role: 'leader', leaderOf: ['Music Ministry'], ministries: ['Music Ministry'] },
  swlead:   { approved: true,  role: 'leader', leaderOf: ['Soul Winning'], ministries: [] },
  music:    { approved: true,  role: 'member', leaderOf: [], ministries: ['Music Ministry'] },
  nursery:  { approved: true,  role: 'member', leaderOf: [], ministries: ['Nursery'] },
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
    await setDoc(doc(db, 'scheduleRequests', 'r1'), { eventId: 'sched', assignedToUid: 'music', createdByUid: 'leader', status: 'pending', ministry: 'Music Ministry' });
    await setDoc(doc(db, 'chats', 'Nursery'), {});
    await setDoc(doc(db, 'chats/Nursery/messages', 'm1'), { text: 'hi', uid: 'nursery', name: 'nursery', isPrayer: false });
    await setDoc(doc(db, 'conversations', 'music__nursery'), { participants: ['music', 'nursery'], lastMessage: 'hello' });
    await setDoc(doc(db, 'conversations/music__nursery/messages', 'd1'), { senderId: 'music', text: 'hello' });
    await setDoc(doc(db, 'messages', 'dm1'), { kind: 'dm', cid: 'music__nursery', participants: ['music', 'nursery'], senderId: 'music', recipientId: 'nursery', text: 'compat dm' });
    await setDoc(doc(db, 'users/nursery/fcmTokens', 't1'), { token: 'tok' });
    await setDoc(doc(db, 'users', 'plain'), { name: 'plain', approved: true, role: 'member', leaderOf: [], ministries: ['Media'] });
    await setDoc(doc(db, 'users', 'pend2'), { name: 'pend2', approved: false, role: 'member', leaderOf: [], ministries: [] });
    await setDoc(doc(db, 'photos', 'p1'), { uploadedByUid: 'music', caption: 'x', storagePath: 'church-photos/music/a.jpg' });
    await setDoc(doc(db, 'soulWinningTerritories', 'terr1'), { name: 'Area', assignedUids: ['nursery'], assignedPeople: [{ uid: 'nursery', name: 'n', responseStatus: 'pending' }] });
    await setDoc(doc(db, 'soulWinningAssignments', 'sa1'), { territoryId: 'terr1', assignedToUid: 'nursery', createdByUid: 'swlead', status: 'pending' });
    await setDoc(doc(db, 'settings', 'homeLayout'), { tileOrder: [] });
    await setDoc(doc(db, 'website', 'home'), { feature1Title: 'Welcome' });
    await setDoc(doc(db, 'musicGroups', 'g1'), { name: 'Group', memberUids: ['music'] });
  });
}

const dbOf = (uid, claims) => (uid ? env.authenticatedContext(uid, claims || {}).firestore() : env.unauthenticatedContext().firestore());
const stOf = (uid, claims) => (uid ? env.authenticatedContext(uid, claims || {}).storage() : env.unauthenticatedContext().storage());
const bytes = (n) => new Uint8Array(n);

async function main() {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc',
    firestore: { rules: fs.readFileSync('../../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8185 },
    storage: { rules: fs.readFileSync('../../storage.rules', 'utf8'), host: '127.0.0.1', port: 9299 },
  });
  await env.clearFirestore();
  await env.clearStorage();
  await seed();

  const anon = dbOf(null), pending = dbOf('pending'), sneaky = dbOf('sneaky');
  const music = dbOf('music'), nursery = dbOf('nursery'), leader = dbOf('leader'), admin = dbOf('admin');
  const claimadm = dbOf('claimadm', { admin: true }), swlead = dbOf('swlead'), plain = dbOf('plain');

  console.log('\n== Unauthenticated reads');
  await t('anon cannot list users', () => deny(getDocs(collection(anon, 'users'))));
  await t('anon cannot read a user doc', () => deny(getDoc(doc(anon, 'users/music'))));
  await t('anon can read public event', () => allow(getDoc(doc(anon, 'events/pub'))));
  await t('anon cannot read private event', () => deny(getDoc(doc(anon, 'events/priv'))));
  await t('anon cannot read legacy Whole Church event without explicit public flag', () => deny(getDoc(doc(anon, 'events/legacyWC'))));
  await t('approved member can read legacy Whole Church event', () => allow(getDoc(doc(music, 'events/legacyWC'))));
  await t('anon cannot query events where ministry==Whole Church', () => deny(getDocs(query(collection(anon, 'events'), where('ministry', '==', 'Whole Church')))));
  await t('anon cannot read legacy Nursery event', () => deny(getDoc(doc(anon, 'events/legacyNur'))));
  await t('anon can query events where public==true', () => allow(getDocs(query(collection(anon, 'events'), where('public', '==', true)))));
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
  await t('member can save own websiteHome copy', () => allow(setDoc(doc(music, 'users/music'), { websiteHome: { a: 1 } }, { merge: true })));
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

  console.log('\n== Ministry chats');
  await t('nursery member reads Nursery room', () => allow(getDocs(collection(nursery, 'chats/Nursery/messages'))));
  await t('nursery member posts in Nursery room', () => allow(addDoc(collection(nursery, 'chats/Nursery/messages'), { text: 'hello', uid: 'nursery', name: 'n', isPrayer: false, createdAt: new Date() })));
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
  await t('assigned member can set own assignmentStatus', () => allow(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'available' })));
  await t('assigned song lead can set assignmentStatus+song+title', () => allow(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'unavailable', song: 'Amazing Grace', title: 'music — Amazing Grace' })));
  await t('assigned member cannot change event title alone', () => deny(updateDoc(doc(music, 'events/sched'), { title: 'hijack' })));
  await t('assigned member cannot change event date', () => deny(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'available', date: '2030-01-01' })));
  await t('assigned member cannot change public flag', () => deny(updateDoc(doc(music, 'events/sched'), { public: true })));
  await t('assigned member cannot set invalid assignmentStatus', () => deny(updateDoc(doc(music, 'events/sched'), { assignmentStatus: 'whatever' })));
  await t('UNassigned member cannot change assignmentStatus', () => deny(updateDoc(doc(nursery, 'events/sched'), { assignmentStatus: 'available' })));
  await t('member cannot delete event', () => deny(deleteDoc(doc(music, 'events/sched'))));
  await t('music leader can edit/delete Music event', () => allow(deleteDoc(doc(leader, 'events/sched'))));

  console.log('\n== scheduleRequests');
  await t('assignee queries own requests', () => allow(getDocs(query(collection(music, 'scheduleRequests'), where('assignedToUid', '==', 'music')))));
  await t('member cannot list all requests', () => deny(getDocs(collection(music, 'scheduleRequests'))));
  await t('other member cannot query someone elses requests', () => deny(getDocs(query(collection(music, 'scheduleRequests'), where('assignedToUid', '==', 'nursery')))));
  await t('leader lists all requests', () => allow(getDocs(collection(leader, 'scheduleRequests'))));
  await t('assignee responds to own request', () => allow(updateDoc(doc(music, 'scheduleRequests/r1'), { status: 'available', respondedAt: new Date() })));
  await t('other member cannot respond to request', () => deny(updateDoc(doc(plain, 'scheduleRequests/r1'), { status: 'available' })));
  await t('assignee cannot reassign request', () => deny(updateDoc(doc(music, 'scheduleRequests/r1'), { assignedToUid: 'nursery' })));
  await t('member cannot create request', () => deny(addDoc(collection(music, 'scheduleRequests'), { assignedToUid: 'nursery', createdByUid: 'music', status: 'pending' })));
  await t('leader creates request', () => allow(addDoc(collection(leader, 'scheduleRequests'), { assignedToUid: 'music', createdByUid: 'leader', status: 'pending' })));

  console.log('\n== Direct messages / conversations / reads / fcmTokens');
  await t('participant reads conversation', () => allow(getDoc(doc(music, 'conversations/music__nursery'))));
  await t('participant lists own conversations', () => allow(getDocs(query(collection(music, 'conversations'), where('participants', 'array-contains', 'music')))));
  await t('non-participant cannot read conversation', () => deny(getDoc(doc(leader, 'conversations/music__nursery'))));
  await t('non-participant cannot list all conversations', () => deny(getDocs(collection(leader, 'conversations'))));
  await t('admin cannot read others conversation (privacy)', () => deny(getDoc(doc(admin, 'conversations/music__nursery'))));
  await t('participant reads DM messages', () => allow(getDocs(collection(nursery, 'conversations/music__nursery/messages'))));
  await t('non-participant cannot read DM messages', () => deny(getDocs(collection(leader, 'conversations/music__nursery/messages'))));
  await t('participant sends DM', () => allow(setDoc(doc(nursery, 'conversations/music__nursery/messages/d2'), { senderId: 'nursery', text: 'reply', createdAt: new Date() })));
  await t('participant cannot spoof senderId', () => deny(setDoc(doc(nursery, 'conversations/music__nursery/messages/d3'), { senderId: 'music', text: 'fake' })));
  await t('create conversation with correct id', () => allow(setDoc(doc(music, 'conversations/leader__music'), { participants: ['leader', 'music'], lastMessage: 'hi' })));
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
  await t('compat DM create by sender participant', () => allow(setDoc(doc(music, 'messages/dm2'), { kind: 'dm', cid: 'music__nursery', participants: ['music', 'nursery'], senderId: 'music', recipientId: 'nursery', text: 'hi' })));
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
  await t('pending user uploads own avatar', () => allow(uploadBytes(ref(stOf('sneaky'), 'profile-pics/sneaky/avatar.jpg'), bytes(1024), jpg)));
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

  const pass = results.filter(r => r.ok).length, fail = results.length - pass;
  console.log('\nTOTAL', results.length, 'PASS', pass, 'FAIL', fail);
  fs.writeFileSync('test-results.json', JSON.stringify({ total: results.length, pass, fail, results }, null, 1));
  await env.cleanup();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
