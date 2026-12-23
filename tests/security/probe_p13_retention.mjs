// Launch-gate retention & security probe for feat/soul-map 9b81802
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  handleResearch,
  sweepResearchRetention,
  mentionsMinor,
  safeSourceUrl,
} from '../../TBC-APP/soul-research.js';

const sql1 = fs.readFileSync(new URL('../../migrations/0001_soul_research.sql', import.meta.url), 'utf8');
const sql2 = fs.readFileSync(new URL('../../migrations/0002_soul_research_append_only.sql', import.meta.url), 'utf8');
const sql3 = fs.readFileSync(new URL('../../migrations/0003_soul_research_retention.sql', import.meta.url), 'utf8');

function makeD1(seedBeforeM3 = null) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(sql1);
  sqlite.exec(sql2);
  if (seedBeforeM3) seedBeforeM3(sqlite);
  sqlite.exec(sql3);

  const wrap = (sql) => {
    let args = [];
    const st = {
      _sql: sql,
      _args: () => args,
      bind(...a) { args = a; return st; },
      async first() { return sqlite.prepare(sql).get(...args) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
      async run() { sqlite.prepare(sql).run(...args); return { success: true }; },
    };
    return st;
  };
  return {
    sqlite,
    prepare: wrap,
    async batch(sts) {
      sqlite.exec('BEGIN');
      try {
        for (const s of sts) sqlite.prepare(s._sql).run(...s._args());
        sqlite.exec('COMMIT');
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

const kp = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true, ['sign', 'verify']
);
const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
pub.kid = 'k1';
const b64 = (i) => {
  const b = typeof i === 'string' ? new TextEncoder().encode(i) : new Uint8Array(i);
  let s = ''; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
let tNow = Date.UTC(2026, 11, 23, 18, 0, 0);
async function tok(uid) {
  const s = Math.floor(tNow / 1000);
  const h = b64(JSON.stringify({ alg: 'RS256', kid: 'k1' }));
  const p = b64(JSON.stringify({ aud: 'tbc-app-60125', iss: 'https://securetoken.google.com/tbc-app-60125', sub: uid, iat: s - 10, auth_time: s - 20, exp: s + 3600 }));
  const g = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(h + '.' + p));
  return h + '.' + p + '.' + b64(g);
}

const DAY = 24 * 60 * 60 * 1000;
const results = [];
const rec = (g, name, ok, detail = '') => {
  results.push({ g, name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${g} | ${name}${detail ? ' -> ' + detail : ''}`);
};

const DOCS = {
  'users/admin1': { role: 'admin', approved: true, leaderOf: [] },
  'users/leadT1': { role: 'leader', approved: true, leaderOf: ['Soul Winning'] },
  'users/leadT2': { role: 'leader', approved: true, leaderOf: ['Soul Winning'] },
  'users/musicLead': { role: 'leader', approved: true, leaderOf: ['Music Ministry'] },
  'users/memT1': { role: 'member', approved: true, leaderOf: [] },
  'users/pending1': { role: 'leader', approved: false, leaderOf: ['Soul Winning'] },
  'users/suspended1': { role: 'leader', approved: false, suspended: true, leaderOf: ['Soul Winning'] },
  'soulWinningTerritories/t1': { assignedUids: ['leadT1', 'memT1'] },
  'soulWinningTerritories/t2': { assignedUids: ['leadT2'] },
  'soulWinningHouses/h1': { territoryIds: ['t1'], assignedUids: ['leadT1', 'memT1'] },
  'soulWinningHouses/h2': { territoryIds: ['t2'], assignedUids: ['leadT2'] },
  'soulWinningHouses/h1-nocontact': { territoryIds: ['t1'], assignedUids: ['leadT1', 'memT1'] },
};
const VISITS = {
  'soulWinningHouses/h1/visits': [{ id: 'v1', outcome: 'talked_good' }],
  'soulWinningHouses/h2/visits': [{ id: 'v2', outcome: 'follow_up' }],
  'soulWinningHouses/h1-nocontact/visits': [{ id: 'v3', outcome: 'left_flyer' }],
};

function toFsFields(d) {
  const f = {};
  for (const [k, v] of Object.entries(d)) {
    if (typeof v === 'string') f[k] = { stringValue: v };
    else if (typeof v === 'boolean') f[k] = { booleanValue: v };
    else if (Array.isArray(v)) f[k] = { arrayValue: { values: v.map((x) => ({ stringValue: x })) } };
  }
  return f;
}

const fetchImpl = async (url, init) => {
  const u = String(url);
  const auth = (init && init.headers && init.headers.Authorization) || '';
  let callerUid = '';
  try {
    const part = auth.replace(/^Bearer\s+/i, '').split('.')[1];
    callerUid = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))).sub;
  } catch {}
  const sub = u.match(/\/documents\/(soulWinningHouses\/[^/]+\/visits)/);
  if (sub) {
    const list = VISITS[decodeURIComponent(sub[1])] || [];
    return new Response(JSON.stringify({ documents: list.map((v) => ({ name: 'projects/x/documents/' + v.id, fields: toFsFields(v) })) }), { status: 200 });
  }
  const m = u.match(/\/documents\/([^/]+)\/([^?]+)/);
  if (!m) return new Response('nf', { status: 404 });
  const col = m[1], id = decodeURIComponent(m[2]), key = col + '/' + id;
  if (!(key in DOCS)) return new Response('nf', { status: 404 });
  if (col === 'soulWinningHouses') {
    const prof = DOCS['users/' + callerUid];
    const isMgr = prof && prof.approved && (prof.role === 'admin' || (prof.leaderOf || []).includes('Soul Winning'));
    const assigned = (DOCS[key].assignedUids || []).includes(callerUid);
    if (!isMgr && !assigned) return new Response('denied', { status: 403 });
  }
  return new Response(JSON.stringify({ fields: toFsFields(DOCS[key]) }), { status: 200 });
};

const opts = { get now() { return tNow; }, fetchJwks: async () => ({ keys: [pub] }), fetchImpl };

{
  const db = makeD1((sqlite) => {
    sqlite.prepare("INSERT INTO research_notes (id, house_id, territory_id, summary, status, contains_minor, created_at, created_by) VALUES ('pre-1', 'h1', 't1', 'Pre-existing note', 'draft', 0, '2026-12-01T00:00:00.000Z', 'bot')").run();
  });
  const row = db.sqlite.prepare("SELECT expires_at, keep_state FROM research_notes WHERE id = 'pre-1'").get();
  rec('Migration0003', 'backfills expires_at = created_at + 30d on existing rows',
    row && row.expires_at === '2026-12-31T00:00:00.000Z' && row.keep_state === 'none', JSON.stringify(row));
  let auditAbort = false;
  try { db.sqlite.exec("INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES ('a1','x','u','n','h','t','d'); DELETE FROM research_audit WHERE id='a1';"); } catch (e) { auditAbort = /append-only/i.test(e.message); }
  rec('Migration0003', 'append-only trigger preserved after 0003', auditAbort);
}

{
  const db = makeD1();
  const env = { SOUL_RESEARCH_DB: db, SOUL_RESEARCH_BOT_TOKEN: 'bot-secret', RESEARCH_ENABLED: 'true' };
  let ipn = 1;
  const postNote = async (body) => {
    ipn++;
    return handleResearch(new Request('https://app.test/api/research/notes', {
      method: 'POST',
      headers: { Authorization: 'Bearer bot-secret', 'X-Firebase-Authorization': 'Bearer ' + await tok('leadT1'), 'CF-Connecting-IP': '10.1.0.' + ipn },
      body: JSON.stringify(Object.assign({ houseId: 'h1', territoryId: 't1', contains_minor: false, summary: 'Public listing.', sources: [{ kind: 'public_listing', url: 'https://example.com/1', title: 'Assessor' }] }, body)),
    }), env, opts);
  };
  const rPct = await postNote({ sources: [{ kind: 'public_listing', url: 'https://example.com/search?q=50%25off', title: 'Sale' }] });
  rec('SM-45', 'literal %25 URL (?q=50%25off) allowed', rPct.status === 201, 'status=' + rPct.status);
  const r15 = await postNote({ summary: 'Resident is fifteen' });
  const rPrek = await postNote({ summary: 'Attends pre-k nearby' });
  rec('SM-44', 'fifteen and pre-k blocked', r15.status === 400 && rPrek.status === 400, `fifteen=${r15.status}, pre-k=${rPrek.status}`);
  const ipaCases = [['alpha bɑby', 'b\u0251by'], ['iota kɩd', 'k\u0269d'], ['dotless kıd', 'k\u0131d'], ['upsilon babʊ', 'bab\u028a'], ['gamma babɣ', 'bab\u0263'], ['eng teeŋ', 'tee\u014b'], ['schwa tǝǝn', 't\u01dd\u01ddn'], ['squared 🆃🅴🅴🅽', '\u{1f183}\u{1f174}\u{1f174}\u{1f17d}']];
  const ipaSlipped = [];
  for (const [nm, txt] of ipaCases) { const r = await postNote({ summary: 'Resident ' + txt }); if (r.status !== 400) ipaSlipped.push(nm + '=' + r.status); }
  rec('SM-43', 'IPA & squared lookalikes blocked', ipaSlipped.length === 0, ipaSlipped.join('; '));
}

{
  const db = makeD1();
  const env = { SOUL_RESEARCH_DB: db, SOUL_RESEARCH_BOT_TOKEN: 'bot-secret', RESEARCH_ENABLED: 'true' };
  const call = async (method, path, uid, ip = '20.0.0.1') => handleResearch(
    new Request('https://app.test' + path, { method, headers: { Authorization: 'Bearer ' + await tok(uid), 'CF-Connecting-IP': ip } }),
    env, opts
  );

  const created = new Date(tNow - 10 * DAY).toISOString();
  const activeExp = new Date(tNow + 20 * DAY).toISOString();
  const expiredAt = new Date(tNow - 3600 * 1000).toISOString();
  const dueExp = new Date(tNow + 3 * DAY).toISOString();
  for (const [id, hid, tid, exp] of [
    ['n-t1', 'h1', 't1', dueExp],
    ['n-t2', 'h2', 't2', dueExp],
    ['n-exp', 'h1', 't1', expiredAt],
    ['n-nocontact', 'h1-nocontact', 't1', activeExp],
  ]) {
    db.sqlite.prepare("INSERT INTO research_notes (id, house_id, territory_id, summary, status, contains_minor, created_at, created_by, expires_at, keep_state) VALUES (?, ?, ?, ?, 'draft', 0, ?, 'bot', ?, 'none')")
      .run(id, hid, tid, 'Summary for ' + id, created, exp);
    db.sqlite.prepare("INSERT INTO research_sources (id, note_id, kind, url, title, retrieved_at) VALUES (?, ?, 'public_listing', 'https://example.com/' || ?, 'Src', ?)")
      .run('src-' + id, id, id, created);
  }

  const getH1 = await call('GET', '/api/research/notes?houseId=h1', 'leadT1', '20.0.0.2');
  const getH1Body = await getH1.json();
  const returnedIds = (getH1Body.notes || []).map((n) => n.id);
  rec('Expiry/Read', 'GET /api/research/notes excludes expired note n-exp before sweep',
    !returnedIds.includes('n-exp'), 'returnedIds=' + JSON.stringify(returnedIds));

  const memGet = await call('GET', '/api/research/notes?houseId=h1', 'memT1', '20.0.0.3');
  rec('Authz/MemberRead', 'Non-leader approved member denied GET /api/research/notes (leaders-only check)',
    memGet.status === 403, 'status=' + memGet.status);

  const selfReq = await call('POST', '/api/research/notes/n-t1/keep-request', 'leadT1', '20.0.0.4');
  const selfReqBody = await selfReq.json();
  const selfApp = await call('POST', '/api/research/keep-requests/' + selfReqBody.id + '/approve', 'leadT1', '20.0.0.5');
  rec('Authz/SelfApprove', 'Requester cannot self-approve own keep request',
    selfApp.status === 403, `req=${selfReq.status} (${selfReqBody.id}), selfApprove=${selfApp.status}`);

  const ncReq = await call('POST', '/api/research/notes/n-nocontact/keep-request', 'memT1', '20.0.0.6');
  rec('VisitGate/KeepRequest', 'keep-request denied when house has only left_flyer visit',
    ncReq.status === 400, 'status=' + ncReq.status);
  const ncDirectKeep = await call('POST', '/api/research/notes/n-nocontact/keep', 'leadT1', '20.0.0.7');
  rec('VisitGate/DirectKeep', 'POST /notes/:id/keep denied when house has no contact visit',
    ncDirectKeep.status === 400, 'status=' + ncDirectKeep.status);

  const expDirectKeep = await call('POST', '/api/research/notes/n-exp/keep', 'leadT1', '20.0.0.8');
  rec('Expiry/NoRevive', 'POST /notes/:id/keep refused on already-expired note',
    expDirectKeep.status === 404 || expDirectKeep.status === 400 || expDirectKeep.status === 410, 'status=' + expDirectKeep.status);

  db.sqlite.prepare("UPDATE research_notes SET expires_at = ? WHERE id = 'n-exp'").run(expiredAt);

  db.sqlite.prepare("INSERT INTO research_keep_requests (id, note_id, house_id, territory_id, requested_by, requested_at, status) VALUES ('kr-t2', 'n-t2', 'h2', 't2', 'memT2', ?, 'pending')").run(created);
  for (const [label, uid] of [
    ['cross-territory SW leader (leadT1 on t2)', 'leadT1'],
    ['other ministry leader (musicLead)', 'musicLead'],
    ['regular member (memT1)', 'memT1'],
    ['pending leader (pending1)', 'pending1'],
    ['suspended leader (suspended1)', 'suspended1'],
  ]) {
    const r = await call('POST', '/api/research/keep-requests/kr-t2/approve', uid, '20.0.1.' + uid.length);
    rec('Authz/CrossGroup', label + ' denied approve on t2', r.status === 403, 'status=' + r.status);
  }

  DOCS['soulWinningTerritories/t2'].assignedUids = [];
  const revApp = await call('POST', '/api/research/keep-requests/kr-t2/approve', 'leadT2', '20.0.0.9');
  rec('Authz/RevokedLeader', 'Leader removed from assignedUids after request is denied approve',
    revApp.status === 403, 'status=' + revApp.status);
  DOCS['soulWinningTerritories/t2'].assignedUids = ['leadT2'];

  const app1 = await call('POST', '/api/research/keep-requests/kr-t2/approve', 'leadT2', '20.0.0.10');
  const app1Body = await app1.json();
  const app2 = await call('POST', '/api/research/keep-requests/kr-t2/approve', 'leadT2', '20.0.0.11');
  rec('Retention/NoDoubleApprove', 'Second approve on same request returns 404',
    app1.status === 200 && app2.status === 404, `app1=${app1.status}, app2=${app2.status}`);
  const k1 = await call('POST', '/api/research/notes/n-t2/keep', 'leadT2', '20.0.0.12');
  const k1Body = await k1.json();
  const k2 = await call('POST', '/api/research/notes/n-t2/keep', 'leadT2', '20.0.0.13');
  const k2Body = await k2.json();
  const diffDays = (Date.parse(k2Body.expiresAt) - tNow) / DAY;
  rec('Retention/NoStack60d', 'Direct /keep twice caps at +30d from now (no +60d stack)',
    diffDays <= 30.01 && k1Body.expiresAt === k2Body.expiresAt, `diffDays=${diffDays.toFixed(2)}`);

  const idorDel = await call('DELETE', '/api/research/notes/n-t2', 'leadT1', '20.0.0.14');
  rec('IDOR/DELETE', 'Cross-territory leader leadT1 denied DELETE on t2 note n-t2',
    idorDel.status === 403, 'status=' + idorDel.status);

  const kd1 = await call('GET', '/api/research/keep-due', 'leadT1', '20.0.0.15');
  const kd1Body = await kd1.json();
  const kd1Ters = (kd1Body.items || []).map((x) => x.territoryId);
  rec('KeepDue/Scoping', 'keep-due for leadT1 contains only t1 items (no t2 leak)',
    kd1.status === 200 && kd1Ters.every((t) => t === 't1'), 'territories=' + JSON.stringify(kd1Ters));

  let kdAllowed = 0;
  for (let i = 0; i < 35; i++) {
    const r = await call('GET', '/api/research/keep-due', 'leadT1', '20.0.9.9');
    if (r.status === 200) kdAllowed++;
  }
  rec('RateLimit/Retention', 'GET /api/research/keep-due enforces 30/min rate limit',
    kdAllowed <= 30, `allowed=${kdAllowed}/35`);

  const skipRes = await sweepResearchRetention({ SOUL_RESEARCH_DB: db, RESEARCH_ENABLED: 'false' }, tNow);
  rec('Cron/Disabled', 'sweepResearchRetention skips when RESEARCH_ENABLED != true', skipRes.skipped === true);
  const sw1 = await sweepResearchRetention(env, tNow);
  const sw2 = await sweepResearchRetention(env, tNow);
  const expLeft = db.sqlite.prepare("SELECT COUNT(*) AS c FROM research_notes WHERE id = 'n-exp'").get().c;
  const expSrcLeft = db.sqlite.prepare("SELECT COUNT(*) AS c FROM research_sources WHERE note_id = 'n-exp'").get().c;
  const expAuditCount = db.sqlite.prepare("SELECT COUNT(*) AS c FROM research_audit WHERE note_id = 'n-exp' AND action = 'expired'").get().c;
  rec('Cron/SweepAndIdempotent', 'sweep deletes n-exp & sources, keeps single audit row, idempotent on 2nd run',
    sw1.expired === 1 && sw2.expired === 0 && expLeft === 0 && expSrcLeft === 0 && expAuditCount === 1,
    JSON.stringify({ sw1, sw2, expLeft, expSrcLeft, expAuditCount }));
}

const failed = results.filter((r) => !r.ok);
console.log(`\nprobe_p13_retention summary: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
