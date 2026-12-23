/* Soul winning research access. No search, social, or listing calls live here. */
import { constantTimeEqual } from './push-core.js';

const PROJECT_ID = 'tbc-app-60125';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const SOURCE_KINDS = new Set(['public_social', 'public_listing']);

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function b64urlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJwtPart(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

export async function verifyFirebaseIdToken(token, options) {
  options = options || {};
  if (!token || token.split('.').length !== 3) return null;
  const [headerPart, payloadPart, sigPart] = token.split('.');
  let header;
  let payload;
  try {
    header = decodeJwtPart(headerPart);
    payload = decodeJwtPart(payloadPart);
  } catch (e) {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;
  const now = Math.floor((options.now || Date.now()) / 1000);
  if (payload.aud !== PROJECT_ID || payload.iss !== 'https://securetoken.google.com/' + PROJECT_ID) return null;
  if (!payload.sub || payload.exp <= now || (payload.iat && payload.iat > now + 60)) return null;
  const fetchJwks = options.fetchJwks || (() => fetch(JWKS_URL).then((r) => r.json()));
  const jwks = await fetchJwks();
  const jwk = ((jwks && jwks.keys) || []).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(sigPart),
    new TextEncoder().encode(headerPart + '.' + payloadPart),
  );
  return ok ? { uid: payload.sub } : null;
}

function firestoreValue(field) {
  if (!field || typeof field !== 'object') return null;
  if ('stringValue' in field) return field.stringValue;
  if ('booleanValue' in field) return field.booleanValue;
  if ('arrayValue' in field) return (field.arrayValue.values || []).map(firestoreValue);
  return null;
}

export function isResearchLeader(userDoc) {
  if (!userDoc) return false;
  if (userDoc.role === 'admin') return true;
  return Array.isArray(userDoc.leaderOf) && userDoc.leaderOf.indexOf('Soul Winning') !== -1;
}

export async function readCallerProfile(uid, idToken, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents/users/' + encodeURIComponent(uid);
  const res = await doFetch(url, { headers: { Authorization: 'Bearer ' + idToken } });
  if (!res.ok) return null;
  const body = await res.json();
  const fields = (body && body.fields) || {};
  return {
    role: firestoreValue(fields.role) || '',
    leaderOf: firestoreValue(fields.leaderOf) || [],
    approved: firestoreValue(fields.approved) === true,
  };
}

function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

async function requireLeader(request, options) {
  const token = bearer(request);
  const verified = await verifyFirebaseIdToken(token, options);
  if (!verified) return { error: json({ error: 'Sign in required' }, 401) };
  const profile = await readCallerProfile(verified.uid, token, options && options.fetchImpl);
  if (!profile || !profile.approved || !isResearchLeader(profile)) return { error: json({ error: 'Leaders only' }, 403) };
  return { uid: verified.uid, token };
}

function newId(prefix) {
  return prefix + '-' + crypto.randomUUID();
}

async function audit(db, action, actor, noteId, detail) {
  await db.prepare('INSERT INTO research_audit (id, action, actor, note_id, at, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId('audit'), action, actor, noteId || null, new Date().toISOString(), detail || '')
    .run();
}

export async function handleResearch(request, env, options) {
  options = options || {};
  const url = new URL(request.url);
  const db = env && env.SOUL_RESEARCH_DB;

  if (url.pathname === '/api/research/notes' && request.method === 'POST') {
    const secret = env && env.SOUL_RESEARCH_BOT_TOKEN;
    if (!secret) return json({ error: 'research disabled' }, 503);
    const given = bearer(request);
    if (!given || !(await constantTimeEqual(given, secret))) return json({ error: 'Unauthorized' }, 401);
    if (!db) return json({ error: 'research disabled' }, 503);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON' }, 400); }
    if (!body || body.contains_minor) return json({ error: 'Notes about minors are not allowed' }, 400);
    const sources = Array.isArray(body.sources) ? body.sources : [];
    if (!sources.length || sources.some((s) => !s || !SOURCE_KINDS.has(s.kind) || !s.url)) {
      return json({ error: 'Sources must be public social or public listings' }, 400);
    }
    const id = String(body.id || newId('note'));
    const now = new Date().toISOString();
    await db.prepare('INSERT INTO research_notes (id, house_id, territory_id, request_id, address_key, summary, status, contains_minor, created_at, created_by, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)')
      .bind(id, String(body.houseId || ''), body.territoryId || null, body.requestId || null, body.addressKey || null, String(body.summary || ''), 'draft', now, 'bot')
      .run();
    for (const source of sources) {
      await db.prepare('INSERT INTO research_sources (id, note_id, kind, url, title, retrieved_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(newId('src'), id, source.kind, String(source.url), source.title || '', now)
        .run();
    }
    await audit(db, 'create', 'bot', id, 'bot note');
    return json({ ok: true, id }, 201);
  }

  if (url.pathname === '/api/research/notes' && request.method === 'GET') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    const houseId = url.searchParams.get('houseId') || '';
    if (!houseId) return json({ error: 'houseId required' }, 400);
    if (!db) return json({ notes: [], enabled: false, message: 'Research is not enabled yet' }, 200);
    const rows = await db.prepare('SELECT id, house_id, territory_id, request_id, address_key, summary, status, created_at, created_by FROM research_notes WHERE house_id = ? AND deleted_at IS NULL')
      .bind(houseId).all();
    const notes = [];
    for (const row of (rows.results || [])) {
      const sources = await db.prepare('SELECT kind, url, title, retrieved_at FROM research_sources WHERE note_id = ?').bind(row.id).all();
      await db.prepare('INSERT INTO research_note_access (id, note_id, uid, accessed_at) VALUES (?, ?, ?, ?)')
        .bind(newId('access'), row.id, authz.uid, new Date().toISOString()).run();
      notes.push(Object.assign({}, row, { sources: sources.results || [] }));
    }
    return json({ notes, enabled: true }, 200);
  }

  const del = url.pathname.match(/^\/api\/research\/notes\/([^/]+)$/);
  if (del && request.method === 'DELETE') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    if (!db) return json({ error: 'research disabled' }, 503);
    const noteId = decodeURIComponent(del[1]);
    const now = new Date().toISOString();
    await db.prepare('UPDATE research_notes SET deleted_at = ?, status = ? WHERE id = ? AND deleted_at IS NULL')
      .bind(now, 'deleted', noteId).run();
    await audit(db, 'delete', authz.uid, noteId, 'soft delete');
    return json({ ok: true }, 200);
  }

  return json({ error: 'Not found' }, 404);
}
