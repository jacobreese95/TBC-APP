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
// Published docs carry no updatedBy (F-SC7). Drafts and history add updatedBy.
const pubDoc = (version, extra = {}) => ({
  schemaVersion: 1, site: 'main', page: 'home', version, updatedAt: serverTimestamp(),
  fields: { 'main.home.title': { type: 'heading', text: 'Welcome' } },
  images: {}, lists: {}, layout: {}, ...extra,
});
const good = (uid, version, extra = {}) => ({ ...pubDoc(version), updatedBy: uid, ...extra });
const seeded = (version) => ({ schemaVersion: 1, site: 'main', page: 'home', version, updatedAt: Timestamp.now(), fields: {} });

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
    await setDoc(doc(db, DRAFT), { ...seeded(5), updatedBy: 'admin', baseVersion: 3 });
    await setDoc(doc(db, HIST(3)), { ...seeded(3), updatedBy: 'admin' });
    await setDoc(doc(db, 'contentHistory/main_home'), {});
    await setDoc(doc(db, 'website/home'), { feature1Title: 'Welcome' });
  });
}

async function main() {
  env = await initializeTestEnvironment({
    projectId: 'demo-tbc',
    firestore: { rules: fs.readFileSync(require('path').resolve(__dirname, '../../firestore.rules'), 'utf8'), ...require('./emulator-target.cjs').firestoreEmulatorTarget() },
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
  await t('anon cannot list published content (F-SC4)', () => deny(getDocs(collection(anon, 'content'))));
  await t('member cannot list published content (F-SC4)', () => deny(getDocs(collection(member, 'content'))));
  await t('admin can list published content (F-SC4)', () => allow(getDocs(collection(admin, 'content'))));

  console.log('\n== content (published): writes');
  await t('anon cannot create published', () => deny(setDoc(doc(anon, 'content/app_about'), { ...pubDoc(1), site: 'app', page: 'about' })));
  await t('anon cannot update published', () => deny(setDoc(doc(anon, PUB), pubDoc(4))));
  await t('member cannot write published', () => deny(setDoc(doc(member, PUB), pubDoc(4))));
  await t('leader cannot write published', () => deny(setDoc(doc(leader, PUB), pubDoc(4))));
  await t('pending cannot write published', () => deny(setDoc(doc(pending, PUB), pubDoc(4))));
  await t('user with editor flag cannot write published', () => deny(setDoc(doc(editor, PUB), pubDoc(4))));
  await t('unapproved role=admin cannot write published', () => deny(setDoc(doc(unapprAdmin, PUB), pubDoc(4))));
  await t('admin updates published 3 -> 4', () => allow(setDoc(doc(admin, PUB), pubDoc(4))));
  await t('claim admin updates published 4 -> 5', () => allow(setDoc(doc(claimadm, PUB), pubDoc(5))));
  await t('admin creates new published page at version 1', () => allow(setDoc(doc(admin, 'content/app_home'), { ...pubDoc(1), site: 'app', page: 'home' })));
  await t('admin cannot create published page at version 2', () => deny(setDoc(doc(admin, 'content/app_about'), { ...pubDoc(2), site: 'app', page: 'about' })));
  await t('admin cannot delete published', () => deny(deleteDoc(doc(admin, PUB))));
  await t('anon cannot delete published', () => deny(deleteDoc(doc(anon, PUB))));

  console.log('\n== version rule on content (published now at 5)');
  await t('published same version (5 -> 5) denied', () => deny(setDoc(doc(admin, PUB), pubDoc(5))));
  await t('published skip (5 -> 7) denied', () => deny(setDoc(doc(admin, PUB), pubDoc(7))));
  await t('published decrement (5 -> 4) denied', () => deny(setDoc(doc(admin, PUB), pubDoc(4))));
  await t('published missing version denied', () => { const d = pubDoc(6); delete d.version; return deny(setDoc(doc(admin, PUB), d)); });
  await t('published string version denied', () => deny(setDoc(doc(admin, PUB), pubDoc('6'))));
  await t('published update without version field denied', () => deny(updateDoc(doc(admin, PUB), { updatedAt: serverTimestamp(), updatedBy: 'admin' })));
  await t('published 5 -> 6 allowed', () => allow(updateDoc(doc(admin, PUB), { version: 6, updatedAt: serverTimestamp() })));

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
    b.set(doc(db, PUB), pubDoc(to));
    b.set(doc(db, HIST(histId)), good(uid, to, { publishedBy: uid, note: 'publish', ...snapExtra }));
    return b.commit();
  };
  await t('admin publishes 6 -> 7 with history snapshot in one batch', () => allow(publish(admin, 'admin', 6, 7)));
  await t('member cannot create history version', () => deny(setDoc(doc(member, HIST(7)), good('member', 7))));
  await t('anon cannot create history version', () => deny(setDoc(doc(anon, HIST(8)), good('', 8))));
  await t('admin cannot create history snapshot alone for an unpublished version', () => deny(setDoc(doc(admin, HIST(8)), good('admin', 8))));
  await t('admin cannot create history snapshot whose id differs from its version', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(8));
    b.set(doc(admin, HIST('v8')), good('admin', 8));
    return deny(b.commit());
  });
  await t('publish batch with bad snapshot schemaVersion denied (whole batch)', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(8));
    b.set(doc(admin, HIST(8)), good('admin', 8, { schemaVersion: 2 }));
    return deny(b.commit());
  });
  await t('publish batch with spoofed publishedBy denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(8));
    b.set(doc(admin, HIST(8)), good('admin', 8, { publishedBy: 'member' }));
    return deny(b.commit());
  });
  await t('admin publishes 7 -> 8 with history snapshot', () => allow(publish(admin, 'admin', 7, 8)));
  await t('admin cannot overwrite existing history version', () => deny(setDoc(doc(admin, HIST(8)), good('admin', 8))));
  await t('admin cannot update history version', () => deny(updateDoc(doc(admin, HIST(8)), { note: 'edited', updatedAt: serverTimestamp() })));
  await t('admin cannot delete history version', () => deny(deleteDoc(doc(admin, HIST(8)))));
  await t('member cannot delete history version', () => deny(deleteDoc(doc(member, HIST(8)))));

  console.log('\n== Write validation');
  await t('published bad schemaVersion denied', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { schemaVersion: 2 }))));
  await t('published string schemaVersion denied', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { schemaVersion: '1' }))));
  await t('published missing schemaVersion denied', () => { const d = pubDoc(9); delete d.schemaVersion; return deny(setDoc(doc(admin, PUB), d)); });
  await t('draft bad schemaVersion denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 8, { schemaVersion: 2 }))));
  await t('published with updatedBy denied, even own uid (F-SC7)', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { updatedBy: 'admin' }))));
  await t('published with updatedByName denied (F-SC7)', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { updatedByName: 'Jacob' }))));
  await t('published with email key denied (F-SC7)', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { email: 'a@example.com' }))));
  await t('draft spoofed updatedBy denied', () => deny(setDoc(doc(admin, DRAFT), good('member', 8))));
  await t('draft missing updatedBy denied', () => { const d = good('admin', 8); delete d.updatedBy; return deny(setDoc(doc(admin, DRAFT), d)); });
  await t('published client-chosen updatedAt denied', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { updatedAt: Timestamp.fromMillis(0) }))));
  await t('draft client-chosen updatedAt denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 8, { updatedAt: Timestamp.fromMillis(0) }))));
  await t('published missing updatedAt denied', () => { const d = pubDoc(9); delete d.updatedAt; return deny(setDoc(doc(admin, PUB), d)); });
  await t('published update not refreshing updatedAt denied', () => deny(updateDoc(doc(admin, PUB), { version: 9 })));
  await t('published unknown top-level key denied', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { html: '<script>' }))));
  await t('published fields not a map denied', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { fields: ['x'] }))));
  await t('published lists not a map denied', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { lists: 'x' }))));
  await t('published site/page not matching doc id denied', () => deny(setDoc(doc(admin, PUB), pubDoc(9, { site: 'app' }))));
  await t('admin cannot write malformed id (no site prefix)', () => deny(setDoc(doc(admin, 'content/home'), { ...pubDoc(1), site: '', page: 'home' })));
  await t('admin cannot write malformed id (uppercase)', () => deny(setDoc(doc(admin, 'content/Main_home'), { ...pubDoc(1), site: 'Main', page: 'home' })));
  await t('published 8 -> 9 valid allowed', () => allow(setDoc(doc(admin, PUB), pubDoc(9))));

  console.log('\n== Old siteContent paths stay denied');
  await t('anon cannot read siteContent published', () => deny(getDoc(doc(anon, 'siteContent/home/state/published'))));
  await t('admin cannot write siteContent draft', () => deny(setDoc(doc(admin, 'siteContent/home/state/draft'), pubDoc(1))));

  console.log('\n== F-SC1: caps and layout checks');
  const mapOf = (n) => { const m = {}; for (let i = 0; i < n; i++) m['k' + i] = {}; return m; };
  await t('published 100 fields allowed', () => allow(setDoc(doc(admin, 'content/academy_home'), { ...pubDoc(1), site: 'academy', page: 'home', fields: mapOf(100) })));
  await t('published 101 fields denied', () => deny(setDoc(doc(admin, 'content/academy_about'), { ...pubDoc(1), site: 'academy', page: 'about', fields: mapOf(101) })));
  await t('published 31 images denied', () => deny(setDoc(doc(admin, 'content/academy_about'), { ...pubDoc(1), site: 'academy', page: 'about', images: mapOf(31) })));
  await t('published 30 images allowed', () => allow(setDoc(doc(admin, 'content/academy_about'), { ...pubDoc(1), site: 'academy', page: 'about', images: mapOf(30) })));
  await t('published 21 lists denied', () => deny(setDoc(doc(admin, 'content/gen1_home'), { ...pubDoc(1), site: 'gen1', page: 'home', lists: mapOf(21) })));
  await t('published 20 lists allowed', () => allow(setDoc(doc(admin, 'content/gen1_home'), { ...pubDoc(1), site: 'gen1', page: 'home', lists: mapOf(20) })));
  await t('published 31 layout entries denied', () => { const l = {}; for (let i = 0; i < 31; i++) l['main.home.s' + i] = { cols: 2 }; return deny(setDoc(doc(admin, 'content/gen1_about'), { ...pubDoc(1), site: 'gen1', page: 'about', layout: l })); });
  await t('published 30 layout entries allowed', () => { const l = {}; for (let i = 0; i < 30; i++) l['main.home.s' + i] = { cols: 2 }; return allow(setDoc(doc(admin, 'content/gen1_about'), { ...pubDoc(1), site: 'gen1', page: 'about', layout: l })); });
  await t('layout schema example allowed (slot key with dots, tokens)', () => allow(setDoc(doc(admin, DRAFT), good('admin', 8, { layout: { 'main.home.features': { cols: 2, align: 'left', spacing: 'md', bg: 'none' } } }))));
  await t('layout string token value allowed', () => allow(setDoc(doc(admin, DRAFT), good('admin', 9, { layout: { hero: 'center' } }))));
  await t('layout not a map denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 10, { layout: ['center'] }))));
  // Per-entry layout token checks are not enforceable in rules (1000-expression limit); see RULES.md.

  console.log('\n== F-SC5: site allowlist and page pattern');
  await t('site_home (old name) denied', () => deny(setDoc(doc(admin, 'content/site_home'), { ...pubDoc(1), site: 'site', page: 'home' })));
  await t('unknown site prefix denied', () => deny(setDoc(doc(admin, 'content/foo_bar'), { ...pubDoc(1), site: 'foo', page: 'bar' })));
  await t('ambiguous split main_home_v2 with site main_home denied', () => deny(setDoc(doc(admin, 'content/main_home_v2'), { ...pubDoc(10), site: 'main_home', page: 'v2' })));
  await t('draft with unknown site denied', () => deny(setDoc(doc(admin, 'contentDrafts/tba_home'), { ...good('admin', 1), site: 'tba', page: 'home' })));
  await t('page starting with dash denied', () => deny(setDoc(doc(admin, 'content/main_-x'), { ...pubDoc(1), site: 'main', page: '-x' })));

  console.log('\n== F-SC6: baseVersion >= 0');
  await t('draft negative baseVersion denied', () => deny(setDoc(doc(admin, DRAFT), good('admin', 10, { baseVersion: -5 }))));
  await t('draft baseVersion 0 allowed', () => allow(setDoc(doc(admin, DRAFT), good('admin', 10, { baseVersion: 0 }))));

  console.log('\n== F-SC3: history snapshot integrity');
  await t('history snapshot with different fields denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(10));
    b.set(doc(admin, HIST(10)), good('admin', 10, { fields: { 'main.home.title': { type: 'heading', text: 'Different' } } }));
    return deny(b.commit());
  });
  await t('history snapshot with different layout denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(10));
    b.set(doc(admin, HIST(10)), good('admin', 10, { layout: { hero: 'center' } }));
    return deny(b.commit());
  });
  await t('history snapshot with different images denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(10));
    b.set(doc(admin, HIST(10)), good('admin', 10, { images: { photo: { url: 'https://example.com/a.webp' } } }));
    return deny(b.commit());
  });
  await t('history snapshot missing updatedBy denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(10));
    b.set(doc(admin, HIST(10)), pubDoc(10));
    return deny(b.commit());
  });
  await t('history publishedAt client timestamp denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(10));
    b.set(doc(admin, HIST(10)), good('admin', 10, { publishedAt: Timestamp.fromMillis(0) }));
    return deny(b.commit());
  });
  await t('history publishedAt string denied', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(10));
    b.set(doc(admin, HIST(10)), good('admin', 10, { publishedAt: 'yesterday' }));
    return deny(b.commit());
  });
  await t('later snapshot of current version with different lists denied', () => deny(setDoc(doc(admin, 'contentHistory/gen1_about/versions/1'), { ...good('admin', 1), site: 'gen1', page: 'about', lists: { x: {} } })));

  console.log('\n== Gap 2: publish batch = content update + history create + draft delete');
  await t('admin publishes 9 -> 10 with matching snapshot (publishedAt server time) and deletes draft in one batch', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(10, { layout: { 'main.home.features': { cols: 2, align: 'left', spacing: 'md', bg: 'none' } } }));
    b.set(doc(admin, HIST(10)), good('admin', 10, { layout: { 'main.home.features': { cols: 2, align: 'left', spacing: 'md', bg: 'none' } }, publishedAt: serverTimestamp(), publishedBy: 'admin', note: 'publish' }));
    b.delete(doc(admin, DRAFT));
    return allow(b.commit());
  });
  await t('draft gone after publish batch', async () => { const s = await getDoc(doc(admin, DRAFT)); if (s.exists()) throw new Error('draft still exists'); });
  await t('history 10 recorded', async () => { const s = await getDoc(doc(admin, HIST(10))); if (!s.exists()) throw new Error('missing'); });
  await t('admin recreates draft at version 1 after publish', () => allow(setDoc(doc(admin, DRAFT), good('admin', 1, { baseVersion: 10 }))));
  await t('member cannot delete draft inside a batch', async () => {
    const b = writeBatch(member);
    b.delete(doc(member, DRAFT));
    return deny(b.commit());
  });
  await t('publish batch where published write is invalid rolls back draft delete', async () => {
    const b = writeBatch(admin);
    b.set(doc(admin, PUB), pubDoc(12));
    b.delete(doc(admin, DRAFT));
    await deny(b.commit());
    const s = await getDoc(doc(admin, DRAFT)); if (!s.exists()) throw new Error('draft was deleted');
  });

  console.log('\n== F-SC2: legacy website/* lockdown and websiteHome removal');
  await t('anon gets website/home', () => allow(getDoc(doc(anon, 'website/home'))));
  await t('anon cannot get website/other', () => deny(getDoc(doc(anon, 'website/other'))));
  await t('anon cannot list website', () => deny(getDocs(collection(anon, 'website'))));
  await t('member cannot list website', () => deny(getDocs(collection(member, 'website'))));
  await t('admin can list website', () => allow(getDocs(collection(admin, 'website'))));
  await t('admin updates website/home', () => allow(setDoc(doc(admin, 'website/home'), { feature1Title: 'Welcome' })));
  await t('admin cannot write website/other', () => deny(setDoc(doc(admin, 'website/other'), { a: 1 })));
  await t('admin cannot delete website/home', () => deny(deleteDoc(doc(admin, 'website/home'))));
  await t('member cannot save own websiteHome copy', () => deny(setDoc(doc(member, 'users/member'), { websiteHome: { a: 1 } }, { merge: true })));
  await t('pending cannot save own websiteHome copy', () => deny(setDoc(doc(pending, 'users/pending'), { websiteHome: { a: 1 } }, { merge: true })));
  await t('member can still edit own name', () => allow(updateDoc(doc(member, 'users/member'), { name: 'M' })));
  await t('new signup cannot create profile with websiteHome', () => deny(setDoc(doc(dbOf('newbie'), 'users/newbie'), { name: 'N', approved: false, role: 'member', websiteHome: { a: 1 } })));
  await t('new signup can create plain pending profile', () => allow(setDoc(doc(dbOf('newbie2'), 'users/newbie2'), { name: 'N', approved: false, role: 'member' })));

  const pass = results.filter(r => r.ok).length, fail = results.length - pass;
  console.log('\nCONTENT TOTAL', results.length, 'PASS', pass, 'FAIL', fail);
  await env.cleanup();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(2); });
