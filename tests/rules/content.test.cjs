// Emulator rules tests for the visual editor content collections. Project: demo-tbc (never live).
// Paths: content/{site}_{page} (published), contentDrafts/{site}_{page}, contentHistory/{site}_{page}/versions/{v}
const fs = require('fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, serverTimestamp, Timestamp, writeBatch } =
  require('firebase/firestore');

let env;
const results = [];
async function t(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('PASS', name); }
  catch (e) { results.push({ name, ok: false, err: String(e && e.message || e).slice(0, 300) }); console.log('FAIL', name, '-', String(e && e.message || e).slice(0, 300)); }
}
const allow = (p) => assertSucceeds(p);
const deny = (p) => assertFails(p);
const dbOf = (uid, claims) => (uid ? env.authenticatedContext(uid, claims || {}).firestore() : env.unauthenticatedContext().firestore());

const PUB = 'content/main_home';
const DRAFT = 'contentDrafts/main_home';
const HIST = (v) => 'contentHistory/main_home/versions/' + v;
const good = (uid, version, extra = {}) => ({
  schemaVersion: 1, site: 'main', page: 'home', version, updatedBy: uid, updatedAt: serverTimestamp(),
  fields: { 'main.home.title': { type: 'heading', text: 'Welcome' } },
  images: {}, lists: {}, layout: {}, ...extra,
});
const seeded = (version) => ({ schemaVersion: 1, site: 'main', page: 'home', version, updatedBy: 'admin', updatedAt: Timestamp.now(), fields: {} });

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/admin'), { approved: true, role: 'admin' });
    await setDoc(doc(db, 'users/claimadm'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/unapprAdmin'), { approved: false, role: 'admin' });
    await setDoc(doc(db, 'users/leader'), { approved: true, role: 'leader', leaderOf: ['Music Ministry'] });
    await setDoc(doc(db, 'users/member'), { approved: true, role: 'member' });
    await setDoc(doc(db, 'users/editor'), { approved: true, role: 'member', editor: true }); // no editor role exists; flag must grant nothing
    await setDoc(doc(db, 'users/pending'), { approved: false, role: 'member' });
    await setDoc(doc(db, PUB), seeded(3));
    await setDoc(doc(db, DRAFT), { ...seeded(5), baseVersion: 3 });
    await setDoc(doc(db, HIST(3)), seeded(3));
    await setDoc(doc(db, 'contentHistory/main_home'), {});
    await setDoc(doc(db, 'website/home'), { feature1Title: 'Welcome' });
  });
}

async function main() {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc',
    firestore: { rules: fs.readFileSync(require('path').resolve(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8185 },
  });
  await env.clearFirestore();
  await seed();

  const anon = dbOf(null), member = dbOf('member'), leader = dbOf('leader'), pending = dbOf('pending');
  const editor = dbOf('editor'), unapprAdmin = dbOf('unapprAdmin');
  const admin = dbOf('admin'), claimadm = dbOf('claimadm', { admin: true });

  console.log('\n== content (published): public read');
  await t('anon reads published', () => allow(getDoc(doc(anon, PUB))));
  await t('member reads published', () => allow(getDoc(doc(member, PUB))));
  await t('anon reads missing published page', () => allow(getDoc(doc(anon, 'content/app_home'))));
  await t('anon lists published content', () => allow(getDocs(collection(anon, 'content'))));

  console.log('\n== content (published): writes');
  await t('anon cannot create published', () => deny(setDoc(doc(anon, 'content/app_about'), { ...good('', 1), site: 'app', page: 'about' })));
  await t('anon cannot update published', () => deny(setDoc(doc(anon, PUB), good('', 4))));
  await t('member cannot write published', () => deny(setDoc(doc(member, PUB), good('member', 4))));
  await t('leader cannot write published', () => deny(setDoc(doc(leader, PUB), good('leader', 4))));
  await t('pending cannot write published', () => deny(setDoc(doc(pending, PUB), good('pending', 4))));
  await t('user with editor flag cannot write published', () => deny(setDoc(doc(editor, PUB), good('editor', 4))));
  await t('unapproved role=admin cannot write published', () => deny(setDoc(doc(unapprAdmin, PUB), good('unapprAdmin', 4))));
  await t('admin updates published 3 -> 4', () => allow(setDoc(doc(admin, PUB), good('admin', 4))));
  await t('claim admin updates published 4 -> 5', () => allow(setDoc(doc(claimadm, PUB), good('claimadm', 5))));
  await t('admin creates new published page at version 1', () => allow(setDoc(doc(admin, 'content/app_home'), { ...good('admin', 1), site: 'app', page: 'home' })));
  await t('admin cannot create published page at version 2', () => deny(setDoc(doc(admin, 'content/app_about'), { ...good('admin', 2), site: 'app', page: 'about' })));
  await t('admin cannot delete published', () => deny(deleteDoc(doc(admin, PUB))));
  await t('anon cannot delete published', () => deny(deleteDoc(doc(anon, PUB))));

  console.log('\n== version rule on content (published now at 5)');
  await t('published same version (5 -> 5) denied', () => deny(setDoc(doc(admin, PUB), good('admin', 5))));
  await t('published skip (5 -> 7) denied', () => deny(setDoc(doc(admin, PUB), good('admin', 7))));
  await t('published decrement (5 -> 4) denied', () => deny(setDoc(doc(admin, PUB), good('admin', 4))));
  await t('published missing version denied', () => { const d = good('admin', 6); delete d.version; return deny(setDoc(doc(admin, PUB), d)); });
  await t('published string version denied', () => deny(setDoc(doc(admin, PUB), good('admin', '6'))));
  await t('published update without version field denied', () => deny(updateDoc(doc(admin, PUB), { updatedAt: serverTimestamp(), updatedBy: 'admin' })));
  await t('published 5 -> 6 allowed', () => allow(updateDoc(doc(admin, PUB), { version: 6, updatedAt: serverTimestamp(), updatedBy: 'admin' })));

  console.log('\n== contentDrafts: admin only');
  await t('anon cannot read draft', () => deny(getDoc(doc(anon, DRAFT))));
  await t('member cannot read draft', () => deny(getDoc(doc(member, DRAFT))));
  await t('leader cannot read draft', () => deny(getDoc(doc(leader, DRAFT))));
  await t('pending cannot read draft', () => deny(getDoc(doc(pending, DRAFT))));
  await t('member cannot list drafts', () => deny(getDocs(collection(member, 'contentDrafts'))));
  await t('anon cannot list drafts', () => deny(getDocs(collection(anon, 'contentDrafts'))));
  await t('admin reads draft', () => allow(getDoc(doc(admin, DRAFT))));
  await t('admin lists drafts', () => allow(getDocs(collection(admin, 'contentDrafts'))));
  await t('claim admin reads draft', () => allow(getDoc(doc(claimadm, DRAFT))));
  await t('anon cannot write draft', () => deny(setDoc(doc(anon, DRAFT), good('', 6))));
  await t('member cannot write draft', () => deny(setDoc(doc(member, DRAFT), good('member', 6))));
  await t('leader cannot write draft', () => deny(setDoc(doc(leader, DRAFT), good('leader', 6))));
  await t('user with editor flag cannot write draft', () => deny(setDoc(doc(editor, DRAFT), good('editor', 6))));
  await t('admin updates draft 5 -> 6', () => allow(setDoc(doc(admin, DRAFT), good('admin', 6, { baseVersion: 6 }))));
  await t('admin creates new draft at version 1', () => allow(setDoc(doc(admin, 'contentDrafts/app_home'), { ...good('admin', 1, { baseVersion: 0 }), site: 'app', page: 'home' })));
  await t('admin cannot create draft at version 0', () => deny(setDoc(doc(admin, 'contentDrafts/app_about'), { ...good('admin', 0), site: 'app', page: 'about' })));
  await t('admin cannot create draft at version 2', () => deny(setDoc(doc(admin, 'contentDrafts/app_about'), { ...good('admin', 2), site: 'app', page: 'about' })));
  await t('draft same version (6 -> 6) denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 6))));
  await t('draft skip (6 -> 8) denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 8))));
  await t('draft decrement (6 -> 5) denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 5))));
  await t('draft 6 -> 7 allowed', () => allow(setDoc(doc(admin, DRAFT), good('admin', 7, { baseVersion: 6 }))));
  await t('draft baseVersion string denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 8, { baseVersion: '6' }))));
  await t('member cannot delete draft', () => deny(deleteDoc(doc(member, DRAFT))));
  await t('admin deletes draft (discard)', () => allow(deleteDoc(doc(admin, 'contentDrafts/app_home'))));

  console.log('\n== contentHistory versions: append-only, admin only');
  await t('anon cannot read history', () => deny(getDoc(doc(anon, HIST(3)))));
  await t('member cannot read history', () => deny(getDoc(doc(member, HIST(3)))));
  await t('member cannot list history', () => deny(getDocs(collection(member, 'contentHistory/main_home/versions'))));
  await t('anon cannot read history parent', () => deny(getDoc(doc(anon, 'contentHistory/main_home'))));
  await t('admin reads history version', () => allow(getDoc(doc(admin, HIST(3)))));
  await t('admin lists history', () => allow(getDocs(collection(admin, 'contentHistory/main_home/versions'))));
  await t('admin reads history parent', () => allow(getDoc(doc(admin, 'contentHistory/main_home'))));
  await t('admin cannot write history parent', () => deny(setDoc(doc(admin, 'contentHistory/main_home'), { x: 1 })));

  // Publish batch: published 6 -> 7 plus history snapshot 7.
  const publish = (db, uid, from, to, histId = String(to), snapExtra = {}) => {
    const b = writeBatch(db);
    b.set(doc(db, PUB), good(uid, to));
    b.set(doc(db, HIST(histId)), good(uid, to, { publishedBy: uid, note: 'publish', ...snapExtra }));
    return b.commit();
  };
  await t('admin publishes 6 -> 7 with history snapshot in one batch', () => allow(publish(admin, 'admin', 6, 7)));
  await t('member cannot create history version', () => deny(setDoc(doc(member, HIST(7)), good('member', 7))));
  await t('anon cannot create history version', () => deny(setDoc(doc(anon, HIST(8)), good('', 8))));
  await t('admin cannot create history snapshot alone for an unpublished version', () => deny(setDoc(doc(admin, HIST(8)), good('admin', 8))));
  await t('admin cannot create history snapshot whose id differs from its version', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), good('admin', 8));
    b.set(doc(admin, HIST('v8')), good('admin', 8));
    return deny(b.commit());
  });
  await t('publish batch with bad snapshot schemaVersion denied (whole batch)', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), good('admin', 8));
    b.set(doc(admin, HIST(8)), good('admin', 8, { schemaVersion: 2 }));
    return deny(b.commit());
  });
  await t('publish batch with spoofed publishedBy denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), good('admin', 8));
    b.set(doc(admin, HIST(8)), good('admin', 8, { publishedBy: 'member' }));
    return deny(b.commit());
  });
  await t('admin publishes 7 -> 8 with history snapshot', () => allow(publish(admin, 'admin', 7, 8)));
  await t('admin cannot overwrite existing history version', () => deny(setDoc(doc(admin, HIST(8)), good('admin', 8))));
  await t('admin cannot update history version', () => deny(updateDoc(doc(admin, HIST(8)), { note: 'edited', updatedAt: serverTimestamp() })));
  await t('admin cannot delete history version', () => deny(deleteDoc(doc(admin, HIST(8)))));
  await t('member cannot delete history version', () => deny(deleteDoc(doc(member, HIST(8)))));

  console.log('\n== Write validation');
  await t('published bad schemaVersion denied', () => deny(setDoc(doc(admin, PUB), good('admin', 9, { schemaVersion: 2 }))));
  await t('published string schemaVersion denied', () => deny(setDoc(doc(admin, PUB), good('admin', 9, { schemaVersion: '1' }))));
  await t('published missing schemaVersion denied', () => { const d = good('admin', 9); delete d.schemaVersion; return deny(setDoc(doc(admin, PUB), d)); });
  await t('draft bad schemaVersion denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 8, { schemaVersion: 2 }))));
  await t('published spoofed updatedBy denied', () => deny(setDoc(doc(admin, PUB), good('someoneElse', 9))));
  await t('draft spoofed updatedBy denied', () => deny(setDoc(doc(admin, DRAFT), good('member', 8))));
  await t('published missing updatedBy denied', () => { const d = good('admin', 9); delete d.updatedBy; return deny(setDoc(doc(admin, PUB), d)); });
  await t('published client-chosen updatedAt denied', () => deny(setDoc(doc(admin, PUB), good('admin', 9, { updatedAt: Timestamp.fromMillis(0) }))));
  await t('draft client-chosen updatedAt denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 8, { updatedAt: Timestamp.fromMillis(0) }))));
  await t('published missing updatedAt denied', () => { const d = good('admin', 9); delete d.updatedAt; return deny(setDoc(doc(admin, PUB), d)); });
  await t('published update not refreshing updatedAt denied', () => deny(updateDoc(doc(admin, PUB), { version: 9 })));
  await t('published unknown top-level key denied', () => deny(setDoc(doc(admin, PUB), good('admin', 9, { html: '<script>' }))));
  await t('published fields not a map denied', () => deny(setDoc(doc(admin, PUB), good('admin', 9, { fields: ['x'] }))));
  await t('published lists not a map denied', () => deny(setDoc(doc(admin, PUB), good('admin', 9, { lists: 'x' }))));
  await t('published site/page not matching doc id denied', () => deny(setDoc(doc(admin, PUB), good('admin', 9, { site: 'app' }))));
  await t('admin cannot write malformed id (no site prefix)', () => deny(setDoc(doc(admin, 'content/home'), { ...good('admin', 1), site: '', page: 'home' })));
  await t('admin cannot write malformed id (uppercase)', () => deny(setDoc(doc(admin, 'content/Main_home'), { ...good('admin', 1), site: 'Main', page: 'home' })));
  await t('published 8 -> 9 valid allowed', () => allow(setDoc(doc(admin, PUB), good('admin', 9))));

  console.log('\n== Old siteContent paths stay denied');
  await t('anon cannot read siteContent published', () => deny(getDoc(doc(anon, 'siteContent/home/state/published'))));
  await t('admin cannot write siteContent draft', () => deny(setDoc(doc(admin, 'siteContent/home/state/draft'), good('admin', 1))));

  console.log('\n== Legacy website/home unchanged');
  await t('anon still reads website/home', () => allow(getDoc(doc(anon, 'website/home'))));
  await t('member still cannot write website/home', () => deny(setDoc(doc(member, 'website/home'), { feature1Title: 'hack' })));
  await t('admin still writes website/home', () => allow(setDoc(doc(admin, 'website/home'), { feature1Title: 'Welcome' })));

  const pass = results.filter(r => r.ok).length, fail = results.length - pass;
  console.log('\nCONTENT TOTAL', results.length, 'PASS', pass, 'FAIL', fail);
  await env.cleanup();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
