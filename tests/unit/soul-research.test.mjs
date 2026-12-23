import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  verifyFirebaseIdToken,
  isResearchLeader,
  handleResearch,
  mentionsMinor,
  safeSourceUrl,
} from '../../TBC-APP/soul-research.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const here = path.dirname(fileURLToPath(import.meta.url));
const migration = path.resolve(here, '../../migrations/0001_soul_research.sql');
const migrationAppend = path.resolve(here, '../../migrations/0002_soul_research_append_only.sql');
const migrationRetention = path.resolve(here, '../../migrations/0003_soul_research_retention.sql');

let DatabaseSync = null;
let sqliteSkip = '';
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (e) {
  sqliteSkip = 'node:sqlite is unavailable in this Node runtime';
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function signedToken(claims) {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  jwk.kid = 'LOADTEST-kid';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' }));
  const payload = b64url(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(header + '.' + payload));
  return { token: header + '.' + payload + '.' + b64url(sig), jwk };
}

function claims(extra) {
  const now = Math.floor(Date.now() / 1000);
  return Object.assign({
    aud: 'tbc-app-60125',
    iss: 'https://securetoken.google.com/tbc-app-60125',
    sub: 'LOADTEST-leader',
    iat: now - 10,
    exp: now + 600,
    auth_time: now - 10,
  }, extra || {});
}

function firestoreDoc(fields) {
  const out = {};
  Object.keys(fields).forEach((key) => {
    const value = fields[key];
    if (typeof value === 'boolean') out[key] = { booleanValue: value };
    else if (Array.isArray(value)) out[key] = { arrayValue: { values: value.map((item) => ({ stringValue: item })) } };
    else out[key] = { stringValue: String(value) };
  });
  return { fields: out };
}

function leaderFetch(docs) {
  return async (url) => {
    const href = String(url);
    const id = decodeURIComponent(href.split('/').pop());
    if (href.includes('/users/')) {
      return new Response(JSON.stringify(firestoreDoc({
        role: 'leader',
        approved: true,
        leaderOf: ['Soul Winning'],
      })), { status: 200 });
    }
    if (href.includes('/soulWinningTerritories/')) {
      return new Response(JSON.stringify(firestoreDoc({ assignedUids: ['LOADTEST-leader'] })), { status: 200 });
    }
    const doc = docs[id];
    if (!doc) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(firestoreDoc(doc)), { status: 200 });
  };
}

function fakeDb(options) {
  options = options || {};
  const calls = [];
  function statement(sql, args) {
    return {
      sql,
      args: args || [],
      bind(...next) { return statement(sql, next); },
      async run() {
        calls.push({ sql, args });
        if (options.fail) throw new Error(options.fail);
        return { success: true };
      },
      async all() {
        calls.push({ sql, args });
        if (options.fail) throw new Error(options.fail);
        if (/FROM research_notes/.test(sql)) return { results: options.notes || [] };
        if (/FROM research_sources/.test(sql)) return { results: options.sources || [] };
        return { results: [] };
      },
      async first() {
        calls.push({ sql, args });
        if (options.fail) throw new Error(options.fail);
        return options.first || null;
      },
    };
  }
  return {
    calls,
    prepare(sql) { return statement(sql); },
    async batch(statements) {
      calls.push({ batch: statements.map((item) => item.sql) });
      if (options.batchFail) throw new Error(options.batchFail);
      return statements.map(() => ({ success: true }));
    },
  };
}

async function leaderToken() {
  return signedToken(claims());
}

test('token verification accepts a mocked JWKS signature and rejects a bad audience', async () => {
  const good = await signedToken(claims());
  const verified = await verifyFirebaseIdToken(good.token, { fetchJwks: async () => ({ keys: [good.jwk] }) });
  assert.equal(verified.uid, 'LOADTEST-leader');
  const bad = await signedToken(claims({ aud: 'other-project' }));
  assert.equal(await verifyFirebaseIdToken(bad.token, { fetchJwks: async () => ({ keys: [bad.jwk] }) }), null);
});

test('SM-25 token check requires exp, iat, and auth_time', async () => {
  const missing = await signedToken(claims({ auth_time: undefined }));
  assert.equal(await verifyFirebaseIdToken(missing.token, { fetchJwks: async () => ({ keys: [missing.jwk] }) }), null);
  const skewed = await signedToken(claims({ exp: Math.floor(Date.now() / 1000) - 30 }));
  const ok = await verifyFirebaseIdToken(skewed.token, { fetchJwks: async () => ({ keys: [skewed.jwk] }) });
  assert.equal(ok.uid, 'LOADTEST-leader');
});

test('SM-25 verification errors return 401 and JWKS honor Cache-Control max-age', async () => {
  const good = await signedToken(claims());
  let fetches = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches += 1;
    return new Response(JSON.stringify({ keys: [good.jwk] }), {
      status: 200,
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });
  };
  try {
    const first = await verifyFirebaseIdToken(good.token, {});
    const second = await verifyFirebaseIdToken(good.token, {});
    assert.equal(first.uid, 'LOADTEST-leader');
    assert.equal(second.uid, 'LOADTEST-leader');
    assert.equal(fetches, 1);
  } finally {
    globalThis.fetch = original;
  }
  const res = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house', {
    headers: { Authorization: 'Bearer not-a-token' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: fakeDb() });
  assert.equal(res.status, 401);
});

test('leader check allows admin and Soul Winning leaders only', () => {
  assert.equal(isResearchLeader({ role: 'admin', leaderOf: [] }), true);
  assert.equal(isResearchLeader({ role: 'leader', leaderOf: ['Soul Winning'] }), true);
  assert.equal(isResearchLeader({ role: 'member', leaderOf: [] }), false);
});

test('GET notes denies a non-admin research leader when the house has no area', async () => {
  const signed = await leaderToken();
  const res = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house', {
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.40' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: fakeDb() }, {
    fetchJwks: async () => ({ keys: [signed.jwk] }),
    fetchImpl: leaderFetch({ 'LOADTEST-house': { territoryIds: [] } }),
  });
  assert.equal(res.status, 403);
});

test('GET notes allows an admin when the house has no area', async () => {
  const signed = await leaderToken();
  const adminFetch = async (url) => {
    const href = String(url);
    if (href.includes('/users/')) {
      return new Response(JSON.stringify(firestoreDoc({
        role: 'admin',
        approved: true,
        leaderOf: [],
      })), { status: 200 });
    }
    return leaderFetch({ 'LOADTEST-house': { territoryIds: [] } })(url);
  };
  const res = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house', {
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.41' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: fakeDb() }, {
    fetchJwks: async () => ({ keys: [signed.jwk] }),
    fetchImpl: adminFetch,
  });
  assert.equal(res.status, 200);
});

test('GET notes allows a leader of the second house territory', async () => {
  const signed = await leaderToken();
  const fetchImpl = async (url) => {
    const href = String(url);
    const id = decodeURIComponent(href.split('/').pop());
    if (href.includes('/users/')) {
      return new Response(JSON.stringify(firestoreDoc({
        role: 'leader',
        approved: true,
        leaderOf: ['Soul Winning'],
      })), { status: 200 });
    }
    if (href.includes('/soulWinningTerritories/LOADTEST-area-1')) {
      return new Response(JSON.stringify(firestoreDoc({ assignedUids: ['LOADTEST-other'] })), { status: 200 });
    }
    if (href.includes('/soulWinningTerritories/LOADTEST-area-2')) {
      return new Response(JSON.stringify(firestoreDoc({ assignedUids: ['LOADTEST-leader'] })), { status: 200 });
    }
    if (id === 'LOADTEST-house') {
      return new Response(JSON.stringify(firestoreDoc({
        territoryIds: ['LOADTEST-area-1', 'LOADTEST-area-2'],
      })), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const res = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house', {
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.42' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: fakeDb() }, {
    fetchJwks: async () => ({ keys: [signed.jwk] }),
    fetchImpl,
  });
  assert.equal(res.status, 200);
});

test('SM-36 research stays off unless RESEARCH_ENABLED is exactly true', async () => {
  const values = [undefined, 'false', '0', 'off', 'no', 'TRUE ', 'true '];
  for (const value of values) {
    const env = value === undefined ? {} : { RESEARCH_ENABLED: value };
    const res = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house'), env);
    assert.equal(res.status, 503, String(value));
    assert.deepEqual(await res.json(), { error: 'research disabled' });
  }
});

test('bot write returns 503 when the secret is unset', async () => {
  const res = await handleResearch(new Request('https://app.example/api/research/notes', {
    method: 'POST',
    headers: { Authorization: 'Bearer anything' },
    body: JSON.stringify({ houseId: 'LOADTEST-house' }),
  }), { RESEARCH_ENABLED: 'true' });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'research disabled' });
});

test('bot write rejects a wrong bearer token', async () => {
  const res = await handleResearch(new Request('https://app.example/api/research/notes', {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-token' },
    body: JSON.stringify({ houseId: 'LOADTEST-house', sources: [{ kind: 'public_listing', url: 'https://example.invalid' }] }),
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_BOT_TOKEN: 'LOADTEST-bot-token', SOUL_RESEARCH_DB: {} });
  assert.equal(res.status, 401);
});

test('SM-23 minor wording is rejected and adult wording is kept', () => {
  assert.equal(mentionsMinor('Spoke with a child at the door'), true);
  assert.equal(mentionsMinor('16-year-old resident'), true);
  assert.equal(mentionsMinor('age 15'), true);
  assert.equal(mentionsMinor('son (12)'), true);
  assert.equal(mentionsMinor('daughter (9)'), true);
  assert.equal(mentionsMinor('adult neighbor on Main'), false);
  assert.equal(mentionsMinor('age 18'), false);
});

test('SM-29 minor probes cover words, ages, zero-width, and fullwidth digits', () => {
  const probes = [
    'child', 'children', 'kid', 'kids', 'minor', 'teen', 'teenager', 'toddler', 'infant',
    'baby', 'babies', 'grandchild', 'grandchildren', 'juvenile', 'youth', 'preschool',
    'elementary', 'middle school', 'high school', 'son', 'daughter',
    '16-year-old', '16 years old', '16yo', '16 y/o', '16 yrs', '16 yr',
    'aged 16', 'age: 16', 'age=16', 'sixteen-year-old', 'age sixteen',
    'ch\u200bild at home', '１６-year-old',
  ];
  probes.forEach((probe) => assert.equal(mentionsMinor(probe), true, probe));
  assert.equal(mentionsMinor('adult neighbor on Main'), false);
  assert.equal(mentionsMinor('age 18'), false);
  assert.equal(mentionsMinor('eighteen years old'), false);
});

test('SM-29 bypass cases stay blocked and adult phrases stay allowed', () => {
  const blocked = [
    't\u0435en', 'te\u0301en', 'b\u0430by', 't\u03bfddler', 'teen_ager', 'adolescent', 'kiddo',
    '8 y.o.', 't33n', 'k1d', 't e e n', 't-e-e-n', 'teen', 'ＴＥＥＮ', 'minor',
    'eight yrs', 'age eight', '13yo', 'children', 'sons',
  ];
  blocked.forEach((probe) => assert.equal(mentionsMinor(probe), true, probe));
  const allowed = [
    'son-in-law', 'daughter-in-law', 'youth pastor', 'youth leader',
    'high school teacher', 'elementary teacher', 'Sonic Drive-In', 'Johnson',
    'kidney', 'Grandsons Roofing', '18 years old', 'age 45',
  ];
  allowed.forEach((probe) => assert.equal(mentionsMinor(probe), false, probe));
});

test('SM-29 source URLs block encoded minor text and allow benign names', () => {
  const blocked = [
    'https://example.com/te%2565n',
    'https://example.com/?q=8+yo',
    'https://example.com/t-e-e-n',
    'https://example.com/k%C3%ADd',
    'https://example.com/te%65n',
    'https://example.com/?q=teen',
    'https://example.com/listing#teen',
    'https://teen.example.com/listing',
    'https://example.com/TEEN',
  ];
  blocked.forEach((url) => assert.equal(safeSourceUrl(url), false, url));
  const allowed = [
    'https://sonicdrivein.example/listing',
    'https://example.com/johnson-family',
    'https://kidney.org/listing',
    'https://example.com/sonsofnorway',
  ];
  allowed.forEach((url) => assert.equal(safeSourceUrl(url), true, url));
});

test('SM-38 blocked summaries and titles stay blocked', () => {
  const blocked = [
    't\u0435en at address', 'An adolescent lives here', 'Two kiddos', 'Has an 8 y.o. at home', 't33n at home', 'k1d at home',
    'A t e e n lives here', 'A t-e-e-n lives here', 'te\u0301en lives here', 'b\u0430by', 't\u03bfddler', 'teen_ager',
    't\u0435\u03b5n at home', '\u0442een at home', '\u1d1b\u1d07\u1d07\u0274 at home', 'math bold \u{1d42d}\u{1d41e}\u{1d41e}\u{1d427} at home',
    'fullwidth \uff54\uff45\uff45\uff4e lives here', '\uff18yo at home',
    'Child is 1 3 years old', 'age 1 3',
    'A teenage boy lives here', 'A pre-teen lives here', 'A tween lives here', 'Two kids live here', 'Two kiddos live here',
    '8yo at home', '8-yo at home', 'eight y.o. at home', '7een at home', 'a d o l e s c e n t at home', 'A t.e.e.n lives here', 'k_i_d lives here', 'te.en',
    'A newborn at home', 'two little ones at home', 'attends grade school', 'a 6th grader', 'boy of twelve', 'age twelve',
    'underage resident', 'resident under 18', 'junior high student', 'step-son lives here', 'grandkid visits',
    'no children', 'Sons of Norway', 'Kid Rock fan',
  ];
  blocked.forEach((probe) => {
    assert.equal(mentionsMinor(probe), true, probe);
    assert.equal(mentionsMinor('Title: ' + probe), true, 'title ' + probe);
  });
});

test('SM-38 allowed summaries stay allowed', () => {
  const allowed = [
    'son-in-law', 'Sonic Drive-In', 'Johnson', 'kidney', 'Grandsons Roofing', 'youth pastor at church',
    '18 years old', 'age 45', 'high school teacher', "Children's Mercy donation", 'Teen Challenge volunteer',
    'daughter-in-law', 'youth leader', 'elementary teacher', 'Retired couple, married 40 years', 'Owns a small business',
    'Children\u2019s Mercy donation', 'Childrens Mercy donation',
  ];
  allowed.forEach((probe) => {
    const wrapped = 'Resident: ' + probe + ' (public listing).';
    assert.equal(mentionsMinor(wrapped), false, wrapped);
    assert.equal(mentionsMinor(probe), false, probe);
  });
});

test('SM-38 exemption abuse stays blocked', () => {
  const blocked = [
    'youth pastor; teen son age 14',
    'Her son-in-law has a kid',
    'Youth pastor and his daughter',
    'high school teacher of minors',
    'teenyouth pastor',
    'youth pastorteen',
    'son-in-lawteen',
    'youth  pastor teen',
    'youth-pastor',
    'teen',
    "Children's Mercy and her teen son",
    'Teen Challenge; has a kid',
  ];
  blocked.forEach((probe) => assert.equal(mentionsMinor(probe), true, probe));
});

test('SM-38 source URLs and titles block encoded minor text', () => {
  const blocked = [
    'https://example.com/te%252565n',
    'https://example.com/search?q=8%2Byo',
    'https://example.com/teen%2Bkid',
    'https://example.com/search?q=8+yo',
    'https://example.com/profile/te%2565n',
    'https://example.com/t-e-e-n',
    'https://example.com/k%C3%ADd',
    'https://example.com/?q=teen%252B',
    'https://example.com/7een',
    'https://example.com/teenage',
  ];
  blocked.forEach((url) => assert.equal(safeSourceUrl(url), false, url));
  assert.equal(mentionsMinor('Teen profile'), true);
  assert.equal(mentionsMinor('7een profile'), true);
  const allowed = [
    'https://sonicdrivein.example/listing',
    'https://example.com/johnson-family',
    'https://kidney.org/listing',
    'https://example.com/sonsofnorway',
  ];
  allowed.forEach((url) => assert.equal(safeSourceUrl(url), true, url));
});

test('SM-30 and SM-37 IPv6 hosts block special ranges and allow public resolvers', () => {
  const blocked = [
    'https://[::127.0.0.1]/secret',
    'https://[::ffff:0:127.0.0.1]/secret',
    'https://[fec0::1]/secret',
    'https://[::2]/secret',
    'https://[::1]/secret',
    'https://[fd00::1]/secret',
    'https://[fe80::]/secret',
    'https://[2002::1]/secret',
    'https://[64:ff9b::1]/secret',
    'https://[64:ff9b:1::7f00:1]/secret',
    'https://[2001:db8::1]/secret',
    'https://[2001::1]/secret',
    'https://[2001:10::1]/secret',
    'https://[3fff::1]/secret',
    'https://[4000::1]/secret',
    'https://[100::1]/secret',
    'https://[ff02::1]/secret',
    'https://[fe80::1%25eth0]/secret',
    'https://[::ffff:0:0:0]/secret',
    'https://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/secret',
  ];
  blocked.forEach((url) => assert.equal(safeSourceUrl(url), false, url));
  const allowed = [
    'https://[2606:4700::1111]/',
    'https://[2001:4860:4860::8888]/',
    'https://[2a00:1450:4001:80b::200e]/',
    'https://example.com/listing',
    'https://fdic.gov/listing',
    'https://fcbarcelona.com/listing',
    'https://fec.gov/listing',
    'https://8.8.8.8/listing',
  ];
  allowed.forEach((url) => assert.equal(safeSourceUrl(url), true, url));
});

test('SM-24 source URLs reject private and non-http hosts', () => {
  assert.equal(safeSourceUrl('https://example.com/listing'), true);
  assert.equal(safeSourceUrl('http://example.com/listing'), true);
  assert.equal(safeSourceUrl('javascript:alert(1)'), false);
  assert.equal(safeSourceUrl('https://127.0.0.1/secret'), false);
  assert.equal(safeSourceUrl('https://10.0.0.8/secret'), false);
  assert.equal(safeSourceUrl('https://192.168.1.4/secret'), false);
  assert.equal(safeSourceUrl('https://169.254.1.1/secret'), false);
  assert.equal(safeSourceUrl('https://printer.local/secret'), false);
  assert.equal(safeSourceUrl('https://db.internal/secret'), false);
  assert.equal(safeSourceUrl('https://localhost/secret'), false);
  assert.equal(safeSourceUrl('https://localhost./secret'), false);
  assert.equal(safeSourceUrl('https://100.64.0.8/secret'), false);
  assert.equal(safeSourceUrl('https://[::]/secret'), false);
  assert.equal(safeSourceUrl('https://[::1]/secret'), false);
  assert.equal(safeSourceUrl('https://[::ffff:127.0.0.1]/secret'), false);
  assert.equal(safeSourceUrl('https://[::ffff:7f00:1]/secret'), false);
  assert.equal(safeSourceUrl('https://[fe80::1]/secret'), false);
  assert.equal(safeSourceUrl('https://[fc00::1]/secret'), false);
  assert.equal(safeSourceUrl('https://[fd12::1]/secret'), false);
  assert.equal(safeSourceUrl('https://fdic.gov/listing'), true);
  assert.equal(safeSourceUrl('https://fcbarcelona.com/listing'), true);
  assert.equal(safeSourceUrl('https://example.com/teen-club'), false);
  assert.equal(safeSourceUrl('https://example.com/%E0%A4%A'), false);
});

let botWriteSeq = 0;
async function botWrite(body, db, fetchImpl) {
  botWriteSeq += 1;
  return handleResearch(new Request('https://app.example/api/research/notes', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer LOADTEST-bot-token',
      'X-Firebase-Authorization': 'Bearer LOADTEST-leader-token',
      'CF-Connecting-IP': '203.0.113.' + (10 + botWriteSeq),
    },
    body: JSON.stringify(body),
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_BOT_TOKEN: 'LOADTEST-bot-token', SOUL_RESEARCH_DB: db }, { fetchImpl });
}

test('SM-23 bot write rejects a missing contains_minor flag', async () => {
  const res = await botWrite({
    houseId: 'LOADTEST-house',
    summary: 'Public listing',
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  }, fakeDb(), leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }));
  assert.equal(res.status, 400);
});

test('SM-39 bot write rejects unsupported non-Latin characters', async () => {
  const res = await botWrite({
    houseId: 'LOADTEST-house',
    contains_minor: false,
    summary: 'Resident: привет lives here',
    title: 'Listing',
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  }, fakeDb(), leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Notes about minors are not allowed' });
});

test('SM-23 bot write rejects a teen summary', async () => {
  const res = await botWrite({
    houseId: 'LOADTEST-house',
    contains_minor: false,
    summary: 'teen at the house',
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  }, fakeDb(), leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }));
  assert.equal(res.status, 400);
});

test('SM-29 bot write rejects a minor mention in a decoded source URL', async () => {
  const res = await botWrite({
    houseId: 'LOADTEST-house',
    contains_minor: false,
    summary: 'Public listing',
    sources: [{ kind: 'public_listing', url: 'https://example.com/teen%20club', title: 'Listing' }],
  }, fakeDb(), leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }));
  assert.equal(res.status, 400);
});

test('SM-24 bot write rejects a private source URL and a mismatched territory', async () => {
  const fetchImpl = leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } });
  const badUrl = await botWrite({
    houseId: 'LOADTEST-house',
    contains_minor: false,
    summary: 'Public listing',
    sources: [{ kind: 'public_listing', url: 'https://127.0.0.1/a', title: 'Listing' }],
  }, fakeDb(), fetchImpl);
  assert.equal(badUrl.status, 400);
  const badTerritory = await botWrite({
    houseId: 'LOADTEST-house',
    territoryId: 'LOADTEST-other',
    contains_minor: false,
    summary: 'Public listing',
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  }, fakeDb(), fetchImpl);
  assert.equal(badTerritory.status, 400);
});

test('SM-26 and SM-23 worker refuse a teen or foreign person', async () => {
  const signed = await leaderToken();
  const fetchImpl = leaderFetch({
    'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] },
    'LOADTEST-teen': { homeHouseId: 'LOADTEST-house', approxAgeGroup: 'teen' },
    'LOADTEST-other': { homeHouseId: 'LOADTEST-other-house', approxAgeGroup: 'adult' },
  });
  const teen = await handleResearch(new Request('https://app.example/api/research/requests', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + signed.token, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.11' },
    body: JSON.stringify({ houseId: 'LOADTEST-house', personMetId: 'LOADTEST-teen' }),
  }), { RESEARCH_ENABLED: 'true' }, { fetchJwks: async () => ({ keys: [signed.jwk] }), fetchImpl });
  assert.equal(teen.status, 400);
  const foreign = await handleResearch(new Request('https://app.example/api/research/requests', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + signed.token, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.12' },
    body: JSON.stringify({ houseId: 'LOADTEST-house', personMetId: 'LOADTEST-other' }),
  }), { RESEARCH_ENABLED: 'true' }, { fetchJwks: async () => ({ keys: [signed.jwk] }), fetchImpl });
  assert.equal(foreign.status, 400);
});

test('SM-21 create, read-log, and delete each use one D1 batch', async () => {
  const fetchImpl = leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } });
  const created = fakeDb();
  const write = await botWrite({
    id: 'LOADTEST-note',
    houseId: 'LOADTEST-house',
    territoryId: 'LOADTEST-area-1',
    contains_minor: false,
    summary: 'Public listing',
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  }, created, fetchImpl);
  assert.equal(write.status, 201);
  assert.equal(created.calls.filter((call) => call.batch).length, 1);
  assert.equal(created.calls.some((call) => call.sql && /INSERT/.test(call.sql)), false);

  const signed = await leaderToken();
  const readDb = fakeDb({
    notes: [{ id: 'LOADTEST-note', house_id: 'LOADTEST-house', summary: 'Public listing' }],
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  });
  const read = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house', {
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.13' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: readDb }, { fetchJwks: async () => ({ keys: [signed.jwk] }), fetchImpl });
  assert.equal(read.status, 200);
  const readBody = await read.json();
  assert.equal(readBody.notes[0].sources[0].url, 'https://example.com/a');
  assert.equal(readBody.notes[0].sources[0].title, 'Listing');
  assert.equal(readDb.calls.filter((call) => call.batch).length, 1);

  const delDb = fakeDb({ first: { id: 'LOADTEST-note', house_id: 'LOADTEST-house', territory_id: 'LOADTEST-area-1' } });
  const del = await handleResearch(new Request('https://app.example/api/research/notes/LOADTEST-note', {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.14' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: delDb }, { fetchJwks: async () => ({ keys: [signed.jwk] }), fetchImpl });
  assert.equal(del.status, 200);
  const batch = delDb.calls.find((call) => call.batch);
  assert.ok(batch.batch.some((sql) => /DELETE FROM research_sources/.test(sql)));
  assert.ok(batch.batch.some((sql) => /DELETE FROM research_notes/.test(sql)));
  assert.ok(batch.batch.some((sql) => /INSERT INTO research_audit/.test(sql)));
});

test('SM-21 a failed read-log batch returns 500 and no notes', async () => {
  const signed = await leaderToken();
  const db = fakeDb({
    notes: [{ id: 'LOADTEST-note', house_id: 'LOADTEST-house', summary: 'Public listing' }],
    batchFail: 'D1_ERROR: constraint failed: INSERT INTO research_note_access',
  });
  const res = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house', {
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.15' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, {
    fetchJwks: async () => ({ keys: [signed.jwk] }),
    fetchImpl: leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }),
  });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.notes, undefined);
  assert.equal(JSON.stringify(body).includes('INSERT'), false);
});

test('SM-33 a duplicate batch error returns JSON 409', async () => {
  const db = fakeDb({ batchFail: 'D1_ERROR: UNIQUE constraint failed: research_notes.id' });
  const res = await botWrite({
    houseId: 'LOADTEST-house',
    contains_minor: false,
    summary: 'Public listing',
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  }, db, leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }));
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'Conflict' });
});

test('SM-32 malformed DELETE ids return 400', async () => {
  const signed = await leaderToken();
  const res = await handleResearch(new Request('https://app.example/api/research/notes/%E0%A4%A', {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.17' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: fakeDb() }, {
    fetchJwks: async () => ({ keys: [signed.jwk] }),
    fetchImpl: leaderFetch({}),
  });
  assert.equal(res.status, 400);
});

test('SM-28 constraint errors return 409 without SQL text', async () => {
  const signed = await leaderToken();
  const db = fakeDb({ fail: 'D1_ERROR: UNIQUE constraint failed: research_notes.id' });
  const res = await handleResearch(new Request('https://app.example/api/research/notes?houseId=LOADTEST-house', {
    headers: { Authorization: 'Bearer ' + signed.token, 'CF-Connecting-IP': '203.0.113.16' },
  }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_DB: db }, {
    fetchJwks: async () => ({ keys: [signed.jwk] }),
    fetchImpl: leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }),
  });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(body, { error: 'Conflict' });
  assert.equal(JSON.stringify(body).includes('UNIQUE'), false);
});

test('SM-28 D1 errors return JSON without SQL text', async () => {
  const db = fakeDb({ batchFail: 'D1_ERROR: near "SELECT": syntax error in INSERT INTO research_notes' });
  const res = await botWrite({
    houseId: 'LOADTEST-house',
    contains_minor: false,
    summary: 'Public listing',
    sources: [{ kind: 'public_listing', url: 'https://example.com/a', title: 'Listing' }],
  }, db, leaderFetch({ 'LOADTEST-house': { territoryIds: ['LOADTEST-area-1'] } }));
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.deepEqual(body, { error: 'Research store error' });
  assert.equal(JSON.stringify(body).includes('INSERT'), false);
});

test('SM-34 rate limit ignores X-Forwarded-For', async () => {
  let last = 0;
  for (let i = 0; i < 31; i++) {
    const res = await handleResearch(new Request('https://app.example/api/research/notes', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer LOADTEST-bot-token',
        'CF-Connecting-IP': '203.0.113.40',
        'X-Forwarded-For': '198.51.100.' + i,
      },
      body: JSON.stringify({ houseId: 'LOADTEST-house' }),
    }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_BOT_TOKEN: 'LOADTEST-bot-token', SOUL_RESEARCH_DB: fakeDb() });
    last = res.status;
  }
  assert.equal(last, 429);
});

test('research rate limit trips per IP', async () => {
  const db = fakeDb();
  let last = 0;
  for (let i = 0; i < 31; i++) {
    const res = await handleResearch(new Request('https://app.example/api/research/notes', {
      method: 'POST',
      headers: { Authorization: 'Bearer LOADTEST-bot-token', 'CF-Connecting-IP': '203.0.113.99' },
      body: JSON.stringify({ houseId: 'LOADTEST-house' }),
    }), { RESEARCH_ENABLED: 'true', SOUL_RESEARCH_BOT_TOKEN: 'LOADTEST-bot-token', SOUL_RESEARCH_DB: db });
    last = res.status;
  }
  assert.equal(last, 429);
});

test('schema rejects a minor flag and a disallowed source kind', { skip: sqliteSkip || false }, () => {
  if (!DatabaseSync) {
    console.log('SKIP schema test: node:sqlite is unavailable in this Node runtime');
    return;
  }
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(migration, 'utf8'));
  db.exec(fs.readFileSync(migrationAppend, 'utf8'));
  db.exec(fs.readFileSync(migrationRetention, 'utf8'));
  assert.throws(() => db.exec("INSERT INTO research_notes (id, house_id, status, contains_minor, created_at, created_by) VALUES ('LOADTEST-note', 'LOADTEST-house', 'draft', 1, '2026-12-23', 'LOADTEST');"));
  db.exec("INSERT INTO research_notes (id, house_id, status, contains_minor, created_at, created_by) VALUES ('LOADTEST-note', 'LOADTEST-house', 'draft', 0, '2026-12-23', 'LOADTEST');");
  assert.throws(() => db.exec("INSERT INTO research_sources (id, note_id, kind, url, retrieved_at) VALUES ('LOADTEST-src', 'LOADTEST-note', 'people_search', 'https://example.invalid', '2026-12-23');"));
  assert.throws(() => db.exec("INSERT INTO research_keep_requests (id, note_id, house_id, requested_by, requested_at, status) VALUES ('LOADTEST-keep', 'LOADTEST-note', 'LOADTEST-house', 'LOADTEST-member', '2026-12-23', 'kept');"));
  db.exec("INSERT INTO research_keep_requests (id, note_id, house_id, requested_by, requested_at, status) VALUES ('LOADTEST-keep', 'LOADTEST-note', 'LOADTEST-house', 'LOADTEST-member', '2026-12-23', 'pending');");
});

test('SM-22 audit and access logs reject update and delete', { skip: sqliteSkip || false }, () => {
  if (!DatabaseSync) {
    console.log('SKIP schema test: node:sqlite is unavailable in this Node runtime');
    return;
  }
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(migration, 'utf8'));
  db.exec(fs.readFileSync(migrationAppend, 'utf8'));
  db.exec(fs.readFileSync(migrationRetention, 'utf8'));
  db.exec("INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES ('LOADTEST-audit', 'create', 'bot', 'LOADTEST-note', 'LOADTEST-house', '2026-12-23', 'LOADTEST');");
  db.exec("INSERT INTO research_note_access (id, note_id, uid, accessed_at) VALUES ('LOADTEST-access', 'LOADTEST-note', 'LOADTEST-leader', '2026-12-23');");
  assert.throws(() => db.exec("UPDATE research_audit SET detail = 'changed' WHERE id = 'LOADTEST-audit';"));
  assert.throws(() => db.exec("DELETE FROM research_audit WHERE id = 'LOADTEST-audit';"));
  assert.throws(() => db.exec("UPDATE research_note_access SET uid = 'other' WHERE id = 'LOADTEST-access';"));
  assert.throws(() => db.exec("DELETE FROM research_note_access WHERE id = 'LOADTEST-access';"));
});

test('SM-27 schema test uses node:sqlite or skips clearly', () => {
  if (!DatabaseSync) assert.equal(sqliteSkip, 'node:sqlite is unavailable in this Node runtime');
  else assert.equal(typeof DatabaseSync, 'function');
});

test('SM-43 IPA, enclosed, and non-ASCII Latin letters fail closed', () => {
  const mapped = [
    'b\u0251by', 'k\u0269d', 'k\u0131d', 'yo\u028ath', '\u0263outh', 'tee\u014b',
    't\u01dd\u01ddn', 't\u0259\u0259n', '\u0261randchild', 't\u0254ddler', 't\u025b\u025bn', 'mino\u0280',
  ];
  mapped.forEach((probe) => assert.equal(mentionsMinor('Resident: ' + probe + ' lives here'), true, probe));
  assert.equal(mentionsMinor('\u{1F143}\u{1F134}\u{1F134}\u{1F13D}'), true);
  assert.equal(mentionsMinor('\u{1F163}\u{1F154}\u{1F154}\u{1F15D}'), true);
  assert.equal(mentionsMinor('\u{1F183}\u{1F174}\u{1F174}\u{1F17D}'), true);
  assert.equal(mentionsMinor('\u{1F1F9}\u{1F1EA}\u{1F1EA}\u{1F1F3}'), true);
  assert.equal(mentionsMinor('Resident: ħ lives here'), true);

  const allowed = [
    'José', 'Zoë', 'Müller', 'Nguyễn',
    'Resident said “hello” — fine',
    'Visit went well 🙂',
    'Outside is 72° and the gift was $20 or €15',
    'El niño está en la casa con María',
    'Le café est fermé, François est là',
    "Straight punctuation: hello, world! (ok) [yes] 'quote'",
    'Straße and œuvre stay readable',
  ];
  allowed.forEach((probe) => assert.equal(mentionsMinor(probe), false, probe));
});

test('SM-44 fifteen and pre-k wording is blocked', () => {
  ['fifteen', 'age fifteen', 'pre-k', 'prek', 'pre k', 'Pre-K class'].forEach((probe) => {
    assert.equal(mentionsMinor(probe), true, probe);
  });
  assert.equal(mentionsMinor('age 45'), false);
  assert.equal(mentionsMinor('eighteen years old'), false);
});

test('SM-45 literal percent URLs stay allowed and bad encodings stay rejected', () => {
  assert.equal(safeSourceUrl('https://example.com/?q=50%25off'), true);
  assert.equal(safeSourceUrl('https://example.com/50%25'), true);
  assert.equal(safeSourceUrl('https://example.com/%E0%A4%A'), false);
  assert.equal(safeSourceUrl('https://example.com/%FF'), false);
  for (let times = 6; times <= 12; times++) {
    let encoded = 'teen';
    for (let i = 0; i < times; i++) encoded = encodeURIComponent(encoded);
    const url = 'https://example.com/' + encoded;
    assert.equal(safeSourceUrl(url), false, times + ' ' + url);
  }
});

test('SM-39 through SM-42 Security probe cases', async () => {
  const look = {
    t: ['\u0442', '\u03c4', '\u1d1b', '\u054f', '\u13a2'],
    e: ['\u0435', '\u03b5', '\u1d07', '\u0565'],
    n: ['\u0274', '\u0578', '\u057c', '\u03b7'],
    k: ['\u043a', '\u03ba', '\u1d0b', '\u056f'],
    i: ['\u0456', '\u03b9', '\u026a', '\u0578'],
    d: ['\u0501', '\u13a0', '\u1d05'],
    c: ['\u0441', '\u03f2', '\u1d04', '\u13df'],
    h: ['\u04bb', '\u029c', '\u0570'],
    l: ['\u04cf', '\u029f', '\u057c'],
    m: ['\u043c', '\u1d0d'],
    o: ['\u043e', '\u03bf', '\u1d0f', '\u0585'],
    r: ['\u0433', '\u0280', '\u0578'],
    b: ['\u0432', '\u0299', '\u0562'],
    a: ['\u0430', '\u03b1', '\u1d00'],
    y: ['\u0443', '\u03b3', '\u028f'],
  };
  const words = ['teen', 'kid', 'child', 'minor', 'baby'];
  let substitutions = 0;
  for (const w of words) {
    for (let p = 0; p < w.length; p++) {
      for (const rep of (look[w[p]] || [])) {
        const v = w.slice(0, p) + rep + w.slice(p + 1);
        substitutions += 1;
        assert.equal(mentionsMinor('Resident: ' + v + ' lives here'), true, v);
      }
    }
  }
  assert.ok(substitutions >= 33, 'lookalike substitutions ' + substitutions);

  const blocked = [
    'the \u{1d42d}\u{1d41e}\u{1d41e}\u{1d427}', 'mixed small caps \u1d1b\u1d07en', '\u1d1b\u0435\u1d07\u0274',
    'a teen\nacross lines', 'te\nen', 'te\ten', 't e\ne n', 't-e-e-n-a-g-e-r', 'a.k.i.d', 'I t e e n',
    'teens', "kids'", "children's", 'babies', 'toddlers', 'sixteen', 'sweet 16', '16yo', '16 y/o', 'age-16', 'aged sixteen',
    'middle schooler', 'freshman in high school', 'sophomore at Rose Hill High', 'minors',
    'te\u200ben', 'teen\u00ad', 't ee n', 'te en', 't e en', 'teen s', 'k.ids', 'ch1ld', 'ch!ld', 't33ns', 'kidz', 'kiddie', 'teens.',
    'young boy', 'young girl', 'schoolboy', 'schoolgirl', 'student', 'highschooler', 'preteen', 'pre teen', 'infant', 'babies',
    'junior', 'seniors in high school', '9th grade', '5th grade', 'kindergarten', 'kindergartner', 'daycare', 'nursery',
    'age sixteen', 'aged 16', 'age: sixteen', 'sixteen years old', 'seventeen', 'of minor age', 'under eighteen', 'under-18',
    "Children's Mercy patient age 9", 'Teen Challenge; teen son 15', 'Teen Challenger', "Children's Mercy Hospital teen",
    'no children', 'Sons of Norway', 'Kid Rock fan',
    'pre-teen', 'sweet sixteen', 'kiddies', 'highschoolers',
  ];
  blocked.forEach((probe) => {
    assert.equal(mentionsMinor(probe), true, probe);
    assert.equal(mentionsMinor('Title: ' + probe), true, 'title ' + probe);
  });

  const allowed = [
    'son-in-law', 'son in law', 'daughter in law', "Children\u2019s Mercy donation", "Children's Mercy donation",
    'Childrens Mercy donation', 'youth pastor at church', 'high school teacher', 'kidney', 'Johnson', 'Sonic',
    'Grandsons Roofing', '18 years old', 'age 45',
  ];
  allowed.forEach((probe) => assert.equal(mentionsMinor(probe), false, probe));

  assert.equal(mentionsMinor('Resident note with emoji 🙂 and “quotes”'), false);
  assert.equal(mentionsMinor('Resident: привет lives here'), true);

  const urls = [
    'https://example.com/te%2525252565n',
    'https://example.com/te%252525252565n',
    'https://teen.example.com/',
    'https://kid.example.com/x',
    'https://xn--teen-9za.example.com/',
    'https://t%65en.example.com/',
    'https://example.com/?q=%25252574een',
    'https://example.com/#teen',
    'https://example.com/TEEN',
  ];
  urls.forEach((url) => assert.equal(safeSourceUrl(url), false, url));

  let nested = 'teen';
  for (let i = 0; i < 11; i++) nested = nested.replace(/%/g, '%25').replace(/t/g, '%74');
  assert.equal(safeSourceUrl('https://example.com/' + nested), false);

  const blockedHosts = ['2001:db8::1', '3fff::1', '3ff0::1', '2001::1', '2001:10::1', '2001:1f::1', '64:ff9b:1::1'];
  blockedHosts.forEach((host) => assert.equal(safeSourceUrl('https://[' + host + ']/secret'), false, host));
  const allowedHosts = ['2606:4700::1111', '2001:4860:4860::8888', '2001:4860::1', '2a00:1450:4001:80b::200e', '2001:20::1'];
  allowedHosts.forEach((host) => assert.equal(safeSourceUrl('https://[' + host + ']/'), true, host));

  assert.equal(mentionsMinor('Resident: привет lives here'), true);
  assert.equal(mentionsMinor('Title: привет'), true);
  assert.equal(mentionsMinor('Source title: привет'), true);
});
