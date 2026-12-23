import { eventAudience, canAnnounceEvent, dedupeTokens, isDeadTokenResult, buildServiceAccountJwt, createRateLimiter, canUseRoom, constantTimeEqual, timestampMs } from './push-core.js';
import { handleResearch, sweepResearchRetention } from './soul-research.js';

/**
 * Cloudflare Worker: static assets + YouTube API proxy + Webster 1828 proxy
 * Secrets: YOUTUBE_API_KEY, FCM_SERVICE_ACCOUNT (set with wrangler secret / Cloudflare dashboard, not in git)
 */
/* ------------------------------------------------------------------
 * Plain HTTP -> HTTPS redirect (301), modelled on generation-one PR #25.
 * Scheme resolution: CF-Visitor ({"scheme":"..."}) is authoritative, then
 * X-Forwarded-Proto, then the request URL's protocol. Loopback hosts
 * (localhost, 127.0.0.1, [::1]; wrangler dev / Playwright) are left on http
 * unless a header explicitly says the client used http.
 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function parseCfVisitorScheme(header) {
  if (!header) return null;
  try {
    const parsed = JSON.parse(header);
    return parsed && typeof parsed.scheme === 'string' ? parsed.scheme.toLowerCase() : null;
  } catch (e) {
    return null;
  }
}

export function isPlainHttp(request) {
  const url = new URL(request.url);
  const cfScheme = parseCfVisitorScheme(request.headers.get('cf-visitor'));
  const xfp = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();

  if (LOOPBACK_HOSTS.has(url.hostname)) {
    if (cfScheme !== null) return cfScheme === 'http';
    return xfp === 'http';
  }

  if (cfScheme !== null) return cfScheme === 'http';
  if (xfp) return xfp === 'http';
  return url.protocol === 'http:';
}

export function httpsRedirect(request) {
  if (!isPlainHttp(request)) return null;
  const target = new URL(request.url);
  target.protocol = 'https:';
  return new Response(null, {
    status: 301,
    headers: { Location: target.toString(), 'X-Content-Type-Options': 'nosniff' },
  });
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      const reminders = await runEventReminders(env, controller.scheduledTime).catch(err => {
        console.error('event reminders failed', err && err.message);
      });
      await sweepResearchRetention(env, controller.scheduledTime).catch(err => console.error('research retention failed', err && err.message));
      return reminders;
    })());
  },

  async fetch(request, env) {
    const redirect = httpsRedirect(request);
    if (redirect) return redirect;

    const url = new URL(request.url);

    // CORS preflight for any /api/* route (POST /api/push/send keeps its own handler below).
    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/') && url.pathname !== '/api/push/send') {
      const isPublicFeed = url.pathname === '/api/public-events';
      const headers = Object.assign(
        {
          'Access-Control-Allow-Methods': isPublicFeed ? 'GET, HEAD, OPTIONS' : 'GET, HEAD, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Reminder-Secret',
          'Access-Control-Max-Age': '86400',
          'X-Content-Type-Options': 'nosniff'
        },
        corsHeaders(request, isPublicFeed ? { publicRead: true } : undefined, env),
      );
      return new Response(null, { status: 204, headers });
    }

    // Health check — confirms this worker.js is the active entrypoint
    if (url.pathname === '/api/health') {
      return json({ ok: true, worker: 'tbc-app', hasAssets: !!env.ASSETS }, 200, null, corsHeaders(request, undefined, env));
    }

    if (url.pathname.startsWith('/api/youtube/')) {
      return proxyYouTube(url, env, request);
    }

    if (url.pathname === '/api/webster1828' || url.pathname.startsWith('/api/webster1828/')) {
      return proxyWebster1828(url, request, env);
    }

    if (url.pathname === '/api/push/send') {
      return handlePushSend(request, env);
    }
    if (url.pathname === '/api/push/run-reminders') {
      const cors = corsHeaders(request, undefined, env);
      if (request.method !== 'POST') return json({ error: 'POST only' }, 405, null, cors);
      const given = request.headers.get('X-Reminder-Secret') || '';
      // P-7: constant-time comparison. Still fails closed when the secret is not configured.
      const secretOk = !!env.REMINDER_TRIGGER_SECRET && given !== '' && await constantTimeEqual(given, env.REMINDER_TRIGGER_SECRET);
      if (!secretOk) return json({ error: 'Forbidden' }, 403, null, cors);
      try { return json(await runEventReminders(env, Date.now()), 200, null, cors); }
      // P-8: log only the message; return a generic body.
      catch (err) { console.error('run reminders failed', err && err.message); return json({ ok: false, error: 'reminders failed' }, 502, null, cors); }
    }

    if (url.pathname === '/api/public-events') {
      return handlePublicEvents(request, env, url);
    }

    if (url.pathname === '/api/map' || url.pathname.startsWith('/api/map/')) {
      return withApiCors(handleSoulMapTiles(request, env), request, env);
    }

    if (url.pathname === '/api/research' || url.pathname.startsWith('/api/research/')) {
      return withApiCors(await handleResearch(request, env), request, env);
    }

    if (url.pathname === '/api/push/status') {
      return json({ ok: true, configured: !!env.FCM_SERVICE_ACCOUNT, compatMode: String(env.PUSH_COMPAT_MODE || '').toLowerCase() === 'true' }, 200, null, corsHeaders(request, undefined, env));
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404, headers: { 'X-Content-Type-Options': 'nosniff' } });
  }
};

async function proxyWebster1828(url, request, env) {
  const cors = corsHeaders(request, undefined, env);
  let word = (url.searchParams.get('word') || '').trim();
  if (!word && url.pathname.startsWith('/api/webster1828/')) {
    try {
      word = decodeURIComponent(url.pathname.replace(/^\/api\/webster1828\/?/, '') || '');
    } catch {
      return json({ error: 'Missing or invalid word' }, 400, null, cors);
    }
  }
  word = word.replace(/[^a-zA-Z'\-\s]/g, ' ').trim().split(/\s+/)[0] || '';
  if (!word || word.length > 40) {
    return json({ error: 'Missing or invalid word' }, 400, null, cors);
  }

  const target =
    'https://webstersdictionary1828.com/Dictionary/' + encodeURIComponent(word);

  try {
    const res = await fetch(target, {
      headers: {
        Accept: 'text/html',
        'User-Agent': 'TBC-Church-App/1.0 (Bible study; +https://tbc-app.jacobreese95.workers.dev)'
      }
    });
    if (!res.ok) {
      return json(
        { word: word, found: false, error: 'Dictionary lookup failed (' + res.status + ')' },
        200,
        null,
        cors
      );
    }
    const html = await res.text();
    const extracted = extractWebsterDefinition(html, word);
    return json(
      {
        word: word,
        found: !!extracted.text,
        title: extracted.title || word,
        text: extracted.text || '',
        source: "Webster's 1828"
      },
      200,
      'public, max-age=86400',
      cors
    );
  } catch (err) {
    // F-3: generic error body; details only in the log.
    console.error('webster proxy failed', err && err.message);
    return json(
      { word: word, found: false, error: 'Webster proxy failed' },
      502,
      null,
      cors
    );
  }
}

function extractWebsterDefinition(html, word) {
  const headMatch = html.match(/<h3 class="dictionaryhead">([\s\S]*?)<\/h3>/i);
  const title = headMatch
    ? headMatch[1].replace(/<[^>]+>/g, '').trim()
    : word;

  let chunk = '';
  const afterHead = html.split(/<h3 class="dictionaryhead">[\s\S]*?<\/h3>\s*<hr\s*\/?>/i)[1];
  if (afterHead) {
    const colEnd = afterHead.search(/<div class="d-md-none"|<div class="col-md-3"|<\/main>/i);
    chunk = colEnd > 0 ? afterHead.slice(0, colEnd) : afterHead.slice(0, 12000);
  }
  if (!chunk) {
    const m = html.match(/<div class="col-md-6">([\s\S]*?)<div class="col-md-3/i);
    if (m) chunk = m[1];
  }

  let text = chunk
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<a[^>]*>/gi, '')
    .replace(/<\/a>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (text.length > 2500) {
    text = text.slice(0, 2500).replace(/\s+\S*$/, '') + '…';
  }
  return { title: title, text: text };
}

// YouTube Data API proxy for sermons.html. The API key (env.YOUTUBE_API_KEY) stays on the server.
// Only the endpoints and query parameters the sermons page uses are allowed through.
const YT_ALLOWED = {
  search: ['part', 'channelId', 'eventType', 'type', 'order', 'maxResults'],
  videos: ['part', 'id'],
  playlistItems: ['part', 'playlistId', 'maxResults', 'pageToken'],
  channels: ['part', 'id', 'forHandle', 'forUsername']
};
const YT_TIMEOUT_MS = 10000;

function ytError(message, status, request, env) {
  return json({ error: { message } }, status, 'no-store', corsHeaders(request, undefined, env));
}

async function proxyYouTube(url, env, request) {
  if (request && request.method !== 'GET') return ytError('GET only', 405, request, env);
  const key = env.YOUTUBE_API_KEY;
  if (!key) return ytError('Sermons are not configured on the server', 503, request, env);

  const rest = url.pathname.replace(/^\/api\/youtube\/?/, '').replace(/\/+$/, '');
  if (!rest || rest.includes('/') || !Object.prototype.hasOwnProperty.call(YT_ALLOWED, rest)) {
    return ytError('Invalid YouTube API path', 400, request, env);
  }
  const allowedParams = YT_ALLOWED[rest];
  for (const name of url.searchParams.keys()) {
    // A client-supplied key is ignored; anything else unknown is refused.
    if (name.toLowerCase() === 'key') continue;
    if (!allowedParams.includes(name)) return ytError('Unsupported YouTube API parameter', 400, request, env);
  }

  const gUrl = new URL('https://www.googleapis.com/youtube/v3/' + rest);
  const cacheUrl = new URL(url.origin + '/api/youtube/' + rest);
  allowedParams.forEach((name) => {
    const v = url.searchParams.get(name);
    if (v != null) { gUrl.searchParams.set(name, v); cacheUrl.searchParams.set(name, v); }
  });
  gUrl.searchParams.set('key', key);

  // Edge cache (keyed without the API key) so repeat visits don't spend YouTube quota.
  let cache = null;
  try { cache = typeof caches !== 'undefined' && caches.default ? caches.default : null; } catch (e) { cache = null; }
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => null);
    if (hit) return hit;
  }

  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), YT_TIMEOUT_MS) : null;
  try {
    const res = await fetch(gUrl.toString(), { headers: { Accept: 'application/json' }, signal: ctrl ? ctrl.signal : undefined });
    const body = await res.text();
    if (!res.ok) {
      // Generic body: never forward Google's error payload. Log only the status.
      console.error('youtube proxy upstream status', res.status, rest);
      return ytError('YouTube is unavailable right now', res.status >= 500 ? 502 : res.status, request, env);
    }
    let parsed;
    try { parsed = JSON.parse(body); } catch (e) { return ytError('YouTube is unavailable right now', 502, request, env); }
    // Live status changes quickly; completed streams and video details can be cached longer.
    const live = rest === 'search' && url.searchParams.get('eventType') === 'live';
    const ttl = live ? 60 : 300;
    const out = new Response(JSON.stringify(parsed), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + ttl, 'X-Content-Type-Options': 'nosniff' }
    });
    if (cache) await cache.put(cacheKey, out.clone()).catch(() => {});
    return out;
  } catch (err) {
    console.error('youtube proxy failed', err && err.name === 'AbortError' ? 'timeout' : (err && err.message));
    return ytError('YouTube is unavailable right now', 502, request, env);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Soul winning map tiles. P1 ships a stub: no R2 binding is configured.
// When a later phase adds an R2 bucket (for example tbc-soul-map), bind it as
// MAP_TILES and this route can start serving PMTiles byte ranges.
function handleSoulMapTiles(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ ok: false, configured: false, error: 'GET only' }, 405);
  }
  const bucket = env && (env.MAP_TILES || env.SOUL_MAP_TILES || env.TBC_SOUL_MAP);
  if (!bucket) {
    return json({
      ok: false,
      configured: false,
      error: 'Soul map tiles are not configured. The R2 map tile binding is not set on this Worker.'
    }, 503);
  }
  return json({
    ok: false,
    configured: true,
    error: 'Soul map tile serving is not enabled in this release.'
  }, 501);
}

// Allowed browser origins for non-public /api/* endpoints.
// /api/public-events intentionally keeps Access-Control-Allow-Origin: * as a public read-only calendar feed.
const ALLOWED_ORIGINS = new Set([
  'https://tbc-app.jacobreese95.workers.dev',
  'https://tbc-website.jacobreese95.workers.dev',
  'https://tbc-academy.jacobreese95.workers.dev',
  'https://generation-one.jacobreese95.workers.dev',
  'https://tbcwichita.com',
  'https://www.tbcwichita.com',
  'https://generationoneict.com',
  'https://www.generationoneict.com'
]);

// Local dev (wrangler dev / Playwright on any port). Plain http on loopback only.
// Only honoured when the env var ALLOW_DEV_ORIGINS is exactly "1". Production never sets it;
// local dev sets it via TBC-APP/.dev.vars and tests via scripts/qa-worker.mjs.
const LOCAL_DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;
function isLocalDevOrigin(origin) {
  return LOCAL_DEV_ORIGIN.test(origin);
}

function devOriginsAllowed(env) {
  return !!env && env.ALLOW_DEV_ORIGINS === '1';
}

function withApiCors(response, request, env) {
  const headers = new Headers(response.headers);
  const cors = corsHeaders(request, undefined, env);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function corsHeaders(request, opts, env) {
  if (opts && opts.publicRead) {
    return { 'Access-Control-Allow-Origin': '*' };
  }
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  const headers = { Vary: 'Origin' };
  if (origin && (ALLOWED_ORIGINS.has(origin) || (devOriginsAllowed(env) && isLocalDevOrigin(origin)))) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function json(obj, status, cache, extraHeaders) {
  const headers = Object.assign(
    {
      'Content-Type': 'application/json',
      'Cache-Control': cache || 'no-store',
      'X-Content-Type-Options': 'nosniff'
    },
    extraHeaders || {}
  );
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers
  });
}


/* ------------------------------------------------------------------
 * POST /api/push/send  – send FCM web push for new DMs, chat messages and events.
 *
 * Request:  Authorization: Bearer <Firebase ID token of the sender>
 *           JSON body, one of:
 *             { "kind": "dm",    "cid": "<conversation id>", "toUid": "<uid>", "messageId": "<clientId>" }
 *             { "kind": "chat",  "room": "Whole Church", "prayer": false }
 *             { "kind": "event", "eventId": "<events doc id>" }
 * Response: { ok, configured, sent, failed, reason? }
 *
 * Secrets / vars (wrangler secret put ...), never committed:
 *   FCM_SERVICE_ACCOUNT  – full JSON of a Firebase service account with the
 *                          "Firebase Cloud Messaging API Admin" role (secret)
 *   FIREBASE_WEB_API_KEY – optional override of the public web API key (var)
 *   PUSH_COMPAT_MODE     – "true" to read tokens from users/{uid}.fcmTokens maps
 *                          (current production rules); default reads users/{uid}/fcmTokens/*
 * If FCM_SERVICE_ACCOUNT is missing the route answers 200 {configured:false} and does nothing.
 * The Worker reads Firestore with the service account's OAuth token (needs
 * roles/datastore.viewer or "Cloud Datastore Viewer"; Cloud Datastore User to prune dead tokens).
 * ------------------------------------------------------------------ */
const PUSH_DEFAULT_API_KEY = 'AIzaSyChN8xvRz0R2Zo6NUEeHRBHib2XoxVb4nE'; // public web API key (already in auth.js)
const PUSH_PROJECT_ID = 'tbc-app-60125';
const PUSH_ROOMS = ['Whole Church', 'Music Ministry', 'Sentry', 'Nursery', 'Media'];

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function pemToPkcs8(pem) {
  const body = pem.replace(/-----BEGIN [^-]+-----/, '').replace(/-----END [^-]+-----/, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

let idTokenKeysCache = { keys: null, exp: 0 };
async function getIdTokenKeys() {
  if (idTokenKeysCache.keys && Date.now() < idTokenKeysCache.exp) return idTokenKeysCache.keys;
  const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error('Could not fetch Google public keys');
  const jwk = await res.json();
  const cc = res.headers.get('cache-control') || '';
  const m = cc.match(/max-age=(\d+)/);
  idTokenKeysCache = { keys: jwk.keys || [], exp: Date.now() + (m ? parseInt(m[1], 10) : 3600) * 1000 };
  return idTokenKeysCache.keys;
}

async function verifyFirebaseIdToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  } catch (e) { return null; }
  if (header.alg !== 'RS256' || !header.kid) return null;
  const keys = await getIdTokenKeys();
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== PUSH_PROJECT_ID || payload.iss !== 'https://securetoken.google.com/' + PUSH_PROJECT_ID) return null;
  if (!payload.sub || typeof payload.sub !== 'string') return null;
  if (!(payload.exp > now) || !(payload.iat <= now + 300)) return null;
  return payload;
}

let saTokenCache = { token: null, exp: 0 };
async function getServiceAccountToken(sa) {
  if (saTokenCache.token && Date.now() < saTokenCache.exp) return saTokenCache.token;
  const assertion = await buildServiceAccountJwt(sa);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + assertion
  });
  const j = await res.json();
  if (!res.ok || !j.access_token) throw new Error('Service account token exchange failed: ' + (j.error || res.status));
  saTokenCache = { token: j.access_token, exp: Date.now() + ((j.expires_in || 3600) - 120) * 1000 };
  return j.access_token;
}

/* Firestore REST helpers (decode typed values) */
const FS_BASE = 'https://firestore.googleapis.com/v1/projects/' + PUSH_PROJECT_ID + '/databases/(default)/documents';
function fsDecode(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return parseInt(v.integerValue, 10);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsDecode);
  if ('mapValue' in v) {
    const o = {};
    const f = v.mapValue.fields || {};
    Object.keys(f).forEach(k => { o[k] = fsDecode(f[k]); });
    return o;
  }
  return null;
}
function fsDoc(d) {
  const o = { id: (d.name || '').split('/').pop(), _path: (d.name || '').split('/documents/')[1] };
  const f = d.fields || {};
  Object.keys(f).forEach(k => { o[k] = fsDecode(f[k]); });
  return o;
}
async function fsGet(path, tok) {
  const res = await fetch(FS_BASE + '/' + path, { headers: { Authorization: 'Bearer ' + tok } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Firestore get ' + path + ' failed: ' + res.status);
  return fsDoc(await res.json());
}
async function fsListAll(path, tok) {
  const out = [];
  let pageToken = '';
  do {
    const res = await fetch(FS_BASE + '/' + path + '?pageSize=300' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''), { headers: { Authorization: 'Bearer ' + tok } });
    if (res.status === 404) return out;
    if (!res.ok) throw new Error('Firestore list ' + path + ' failed: ' + res.status);
    const j = await res.json();
    (j.documents || []).forEach(d => out.push(fsDoc(d)));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}
async function fsRunQuery(structuredQuery, tok, parentPath) {
  const headers = { 'Content-Type': 'application/json' };
  if (tok) headers.Authorization = 'Bearer ' + tok;
  const res = await fetch(FS_BASE + (parentPath ? '/' + parentPath : '') + ':runQuery', {
    method: 'POST',
    headers,
    body: JSON.stringify({ structuredQuery })
  });
  if (!res.ok) {
    const err = new Error('Firestore query failed: ' + res.status);
    err.status = res.status;
    throw err;
  }
  const rows = await res.json();
  return rows.filter(r => r.document).map(r => fsDoc(r.document));
}
async function fsDelete(path, tok) {
  await fetch(FS_BASE + '/' + path, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } }).catch(() => {});
}

// L1/L1b (Security review, Dec 22): only an explicit approved === true counts, for admins too;
// a profile with no approved field, or approved: false, is NOT approved. This matches
// firestore.rules isAdmin()/isApproved(), which require approved == true for profile-based admins,
// so a suspended admin (approved: false, role still 'admin') cannot send or receive pushes.
function isApproved(u) { return !!u && u.approved === true; }
function roleOf(u) { return String((u && u.role) || '').toLowerCase(); }

// Push tokens are stored in users/{uid}/fcmTokens/{hash}. Tokens saved earlier in the legacy
// users/{uid}.fcmTokens map are still read (deduplicated) so existing devices keep receiving pushes.
async function tokensForUser(uid, tok, compat, userDoc) {
  // P-4: encode the uid so it cannot change the Firestore path.
  const uidPath = 'users/' + encodeURIComponent(String(uid));
  const docs = await fsListAll(uidPath + '/fcmTokens', tok);
  const out = docs.map(d => ({ token: d.token, path: uidPath + '/fcmTokens/' + encodeURIComponent(String(d.id)), uid })).filter(t => t.token);
  const seen = new Set(out.map(t => t.token));
  const u = userDoc || await fsGet(uidPath, tok).catch(() => null);
  const map = (u && u.fcmTokens) || {};
  Object.keys(map).forEach(id => {
    const t = map[id] && map[id].token;
    if (t && !seen.has(t)) { seen.add(t); out.push({ token: t, path: null, uid, id, legacy: true }); }
  });
  return dedupeTokens(out);
}

async function sendFcm(tok, message) {
  const res = await fetch('https://fcm.googleapis.com/v1/projects/' + PUSH_PROJECT_ID + '/messages:send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message })
  });
  let j = {};
  try { j = await res.json(); } catch (e) {}
  return { ok: res.ok, status: res.status, error: j.error || null };
}

// Removes a token FCM reported as gone. Subcollection docs are deleted; legacy map entries are cleared.
async function pruneToken(t, tok, compat) {
  if (t.path) { await fsDelete(t.path, tok); return true; }
  if (compat && t.id) {
    const mask = 'updateMask.fieldPaths=' + encodeURIComponent('fcmTokens.' + t.id);
    await fetch(FS_BASE + '/users/' + encodeURIComponent(String(t.uid)) + '?' + mask, {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: {} })
    }).catch(() => {});
    return true;
  }
  return false;
}

// At most 10 event announcements per leader/admin per 10 minutes, and one per event per action per minute
// (stops double-sends from a retried save).
//
// P-3 (Security review, Dec 22): these limits, and the chat/DM limits below, are kept in Worker
// memory and are therefore per isolate. Cloudflare runs many isolates across locations and
// recycles them, so the limits are best effort, not a hard global cap. When a limiter's map
// passes 5000 keys it now evicts only expired entries (see createRateLimiter in push-core.js),
// so active counters are kept. A durable counter (Durable Object, KV, or a Firestore doc) would make it exact.
const eventSendLimit = createRateLimiter(10, 10 * 60000);
const eventDupLimit = createRateLimiter(1, 60000);
// P-2: per-sender limits for chat and DM pushes, and one push per chat/DM message.
const chatSendLimit = createRateLimiter(20, 10 * 60000);
const dmSendLimit = createRateLimiter(20, 10 * 60000);
const messageDupLimit = createRateLimiter(1, 10 * 60000);
// P-1: a chat push must follow a message this sender posted in the room within this window.
const CHAT_MESSAGE_MAX_AGE_MS = 5 * 60000;

// F-1 (Security review, Dec 22): look the message up directly by the id the client sends, instead of
// scanning an unordered limit-50 query (which missed new messages once a member had >50 in a room).
// Returns the message only if it was written by this sender and is at most maxAgeMs old.
function messageIsRecent(msg, nowMs, maxAgeMs) {
  const ms = timestampMs(msg && msg.createdAt);
  return Number.isFinite(ms) && ms <= nowMs + 60000 && nowMs - ms <= maxAgeMs;
}
async function chatMessageById(room, messageId, senderUid, tok, nowMs) {
  const m = await fsGet('chats/' + encodeURIComponent(room) + '/messages/' + encodeURIComponent(messageId), tok);
  if (!m || m.uid !== senderUid) return null;
  if (!messageIsRecent(m, nowMs, CHAT_MESSAGE_MAX_AGE_MS)) return null;
  return m;
}

async function handlePushSend(request, env) {
  const cors = corsHeaders(request, undefined, env);
  if (request.method === 'OPTIONS') {
    const headers = Object.assign({ 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }, cors);
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405, null, cors);

  const authz = request.headers.get('Authorization') || '';
  const idToken = authz.startsWith('Bearer ') ? authz.slice(7) : '';
  let claims = null;
  try { claims = await verifyFirebaseIdToken(idToken); } catch (e) { claims = null; }
  if (!claims) return json({ ok: false, error: 'Invalid or missing Firebase ID token' }, 401, null, cors);
  const senderUid = claims.sub;

  let body = {};
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid JSON' }, 400, null, cors); }
  const kind = String(body.kind || '');
  if (!['dm', 'chat', 'event'].includes(kind)) return json({ ok: false, error: 'Unknown kind' }, 400, null, cors);

  if (!env.FCM_SERVICE_ACCOUNT) {
    return json({ ok: true, configured: false, sent: 0, reason: 'FCM_SERVICE_ACCOUNT secret is not set' }, 200, null, cors);
  }
  let sa;
  try { sa = JSON.parse(env.FCM_SERVICE_ACCOUNT); } catch (e) { return json({ ok: false, configured: false, error: 'FCM_SERVICE_ACCOUNT is not valid JSON' }, 500, null, cors); }

  const compat = String(env.PUSH_COMPAT_MODE || '').toLowerCase() === 'true';
  try {
    const tok = await getServiceAccountToken(sa);
    const sender = await fsGet('users/' + senderUid, tok);
    if (!isApproved(sender)) return json({ ok: false, error: 'Sender is not an approved member' }, 403, null, cors);
    const senderName = (sender && (sender.name || sender.email)) || 'A member';

    let recipients = [];
    let title = 'TBC Church App', text = '', link = '/index.html';

    if (kind === 'dm') {
      const toUid = String(body.toUid || '');
      const cid = String(body.cid || '');
      if (!toUid || !cid || cid !== [senderUid, toUid].sort().join('__')) return json({ ok: false, error: 'Bad conversation' }, 400, null, cors);
      // F-2: a missing messageId is rejected before any Firestore read.
      const dmId = typeof body.messageId === 'string' ? body.messageId.trim() : '';
      if (!dmId) return json({ ok: false, error: 'messageId is required' }, 400, null, cors);
      // confirm a message from this sender exists in the thread (prevents spoofed pushes)
      // The app writes DMs to conversations/{cid}/messages. Also accept a legacy compat-mode
      // message in top-level messages/{id} so pushes keep working for older clients.
      let dmMsg = null;
      const mid = encodeURIComponent(dmId);
      const cm = await fsGet('conversations/' + encodeURIComponent(cid) + '/messages/' + mid, tok);
      if (cm && cm.senderId === senderUid) dmMsg = cm;
      if (!dmMsg) {
        const m = await fsGet('messages/' + mid, tok);
        if (m && m.kind === 'dm' && m.senderId === senderUid && m.cid === cid) dmMsg = m;
      }
      if (!dmMsg) return json({ ok: false, error: 'Message not found' }, 404, null, cors);
      // F-2: same 5-minute max age as chat, so an old DM messageId cannot be replayed later.
      if (!messageIsRecent(dmMsg, Date.now(), CHAT_MESSAGE_MAX_AGE_MS)) {
        return json({ ok: false, error: 'Message is not recent' }, 404, null, cors);
      }
      // P-2: one push per DM message, and a per-sender limit.
      if (!messageDupLimit('dm:' + cid + ':' + dmId)) {
        return json({ ok: true, configured: true, duplicate: true, sent: 0 }, 200, null, cors);
      }
      if (!dmSendLimit(senderUid)) return json({ ok: false, error: 'Too many message notifications; try again later' }, 429);
      // P-4: only approved recipients get DM pushes.
      const recipient = await fsGet('users/' + encodeURIComponent(toUid), tok);
      recipients = isApproved(recipient) ? [toUid] : [];
      title = senderName;
      text = 'Sent you a message';
      link = '/messages.html?to=' + encodeURIComponent(senderUid);
    } else if (kind === 'chat') {
      const room = String(body.room || '');
      if (!PUSH_ROOMS.includes(room)) return json({ ok: false, error: 'Unknown room' }, 400, null, cors);
      // P-1: the sender must be allowed in the room, the same way firestore.rules canUseRoom decides.
      if (!canUseRoom(sender, room)) return json({ ok: false, error: 'Not a member of this room' }, 403, null, cors);
      // F-1: the client sends the id of the message it just saved.
      const chatId = typeof body.messageId === 'string' ? body.messageId.trim() : '';
      if (!chatId) return json({ ok: false, error: 'messageId is required' }, 400, null, cors);
      // P-1: and that message must be the sender's own and recent (the client calls this right after saving one).
      const chatMsg = await chatMessageById(room, chatId, senderUid, tok, Date.now());
      if (!chatMsg) return json({ ok: false, error: 'No recent message from this sender in this room' }, 404, null, cors);
      // P-2: one push per chat message (replays and retries are ignored), plus a per-sender limit.
      if (!messageDupLimit('chat:' + room + ':' + chatMsg.id)) {
        return json({ ok: true, configured: true, duplicate: true, sent: 0 }, 200, null, cors);
      }
      if (!chatSendLimit(senderUid)) return json({ ok: false, error: 'Too many message notifications; try again later' }, 429);
      const users = await fsRunQuery({ from: [{ collectionId: 'users' }], where: { fieldFilter: { field: { fieldPath: 'approved' }, op: 'EQUAL', value: { booleanValue: true } } } }, tok);
      recipients = users.filter(u => {
        if (u.id === senderUid) return false;
        if (room === 'Whole Church' || roleOf(u) === 'admin') return true;
        return Array.isArray(u.ministries) && u.ministries.includes(room);
      }).map(u => u.id);
      // F-3: use the stored message's prayer flag, not the request body's.
      const isPrayer = chatMsg.isPrayer === true;
      title = room + (isPrayer ? ' · Prayer request' : '');
      text = senderName + (isPrayer ? ' posted a prayer request' : ' posted in ' + room);
      link = '/chat-room.html?room=' + encodeURIComponent(room);
    } else if (kind === 'event') {
      const ev = await fsGet('events/' + encodeURIComponent(String(body.eventId || '')), tok);
      if (!ev) return json({ ok: false, error: 'Event not found' }, 404, null, cors);
      // Leaders of this event's ministry, or admins, only (leadership is per group).
      if (!canAnnounceEvent(sender, ev)) {
        return json({ ok: false, error: 'Only leaders of this ministry or admins can announce this event' }, 403, null, cors);
      }
      const action = body.action === 'updated' ? 'updated' : 'created';
      if (!eventSendLimit(senderUid) || !eventDupLimit(ev.id + ':' + action)) {
        return json({ ok: false, error: 'Too many event notifications; try again later' }, 429);
      }
      const users = await fsRunQuery({ from: [{ collectionId: 'users' }], where: { fieldFilter: { field: { fieldPath: 'approved' }, op: 'EQUAL', value: { booleanValue: true } } } }, tok);
      recipients = eventAudience(users, ev, senderUid);
      title = (action === 'updated' ? 'Event updated: ' : 'New event: ') + (ev.title || ev.groupName || 'Church event');
      text = (ev.ministry || 'Whole Church') + (ev.date ? ' · ' + ev.date : '') + (ev.time ? ' ' + ev.time : '') + (ev.recurrence ? ' (repeats)' : '');
      link = '/calendar.html';
    }

    let sent = 0, failed = 0, pruned = 0;
    const targets = [];
    for (const uid of recipients.slice(0, 500)) {
      const ts = await tokensForUser(uid, tok, compat);
      ts.forEach(t => targets.push(t));
    }
    // One device signed in as two accounts should still get a single notification.
    const uniqueTargets = dedupeTokens(targets);
    targets.length = 0;
    uniqueTargets.forEach(t => targets.push(t));
    for (const t of targets) {
      const r = await sendFcm(tok, {
        token: t.token,
        notification: { title: String(title).slice(0, 120), body: String(text).slice(0, 200) },
        data: { link, kind },
        webpush: { fcm_options: { link }, headers: { Urgency: 'high' } }
      });
      if (r.ok) sent++;
      else {
        failed++;
        if (isDeadTokenResult(r)) {
          if (await pruneToken(t, tok, compat)) pruned++;
        }
      }
    }
    return json({ ok: true, configured: true, recipients: recipients.length, targets: targets.length, sent, failed, pruned }, 200, null, cors);
  } catch (err) {
    // P-8: don't expose upstream error details (paths, status codes) to the caller.
    console.error('push send failed', err && err.message);
    return json({ ok: false, configured: true, error: 'push failed' }, 502, null, cors);
  }
}

/* ------------------------------------------------------------------
 * Public calendar + event reminders
 * ------------------------------------------------------------------ */
// Recurrence expansion shared with the browser (calendar-recurrence.js is bundled as text at build time).
// Recurrence expansion: same code as calendar-recurrence.js, embedded so the cron can expand series.
// Keep in sync with calendar-recurrence.js.
const recurrenceModule = { exports: {} };
(function (module) {
/* TBC App – recurring calendar events: pure expansion + form UI + instance edit/delete.
 *
 * Event doc additions (events/{id}):
 *   recurrence: {
 *     freq: 'daily' | 'weekly' | 'monthly',
 *     interval: 1..52,
 *     byWeekday: [0..6]            // weekly only, 0 = Sunday
 *     monthlyMode: 'date' | 'nthWeekday', // monthly only
 *     nth: 1..4 | -1, weekday: 0..6       // monthly nthWeekday (-1 = last)
 *     until: 'YYYY-MM-DD' | null,  // inclusive end date
 *     count: n | null              // max occurrences (alternative to until)
 *   }
 *   exceptions: { 'YYYY-MM-DD': { cancelled: true } | { title, time, description, date (moved), ... } }
 *   recurEnd: 'YYYY-MM-DD' | null  // last possible occurrence, for range queries (null = unbounded)
 *   public: true | false
 *
 * Instances are expanded client-side for the visible range. Instance ids are "<eventId>@<originalDate>".
 * Works in the browser (window.TBCRecurrence) and in Node (module.exports) for the Worker.
 */
(function (root) {
  'use strict';

  var MAX_ITER = 5000;

  function pad(n) { return String(n).padStart(2, '0'); }
  function toKey(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function parseKey(s) {
    var p = String(s || '').split('-');
    if (p.length < 3) return null;
    var d = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)));
    return isNaN(d.getTime()) ? null : d;
  }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setUTCDate(x.getUTCDate() + n); return x; }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }

  function normalizeRule(r) {
    if (!r || !r.freq || r.freq === 'none') return null;
    var freq = String(r.freq);
    if (['daily', 'weekly', 'monthly'].indexOf(freq) === -1) return null;
    var out = { freq: freq, interval: Math.max(1, Math.min(52, parseInt(r.interval, 10) || 1)) };
    if (freq === 'weekly') {
      out.byWeekday = Array.isArray(r.byWeekday) ? r.byWeekday.map(function (x) { return parseInt(x, 10); }).filter(function (x) { return x >= 0 && x <= 6; }) : [];
    }
    if (freq === 'monthly') {
      out.monthlyMode = r.monthlyMode === 'nthWeekday' ? 'nthWeekday' : 'date';
      if (out.monthlyMode === 'nthWeekday') {
        out.nth = parseInt(r.nth, 10) || 1;
        out.weekday = parseInt(r.weekday, 10);
      }
    }
    out.until = r.until && parseKey(r.until) ? String(r.until) : null;
    out.count = r.count ? Math.max(1, parseInt(r.count, 10)) : null;
    return out;
  }

  function nthWeekdayOfMonth(y, m, nth, weekday) {
    if (nth === -1) {
      var last = new Date(Date.UTC(y, m, daysInMonth(y, m)));
      var diff = (last.getUTCDay() - weekday + 7) % 7;
      return addDays(last, -diff);
    }
    var first = new Date(Date.UTC(y, m, 1));
    var off = (weekday - first.getUTCDay() + 7) % 7;
    var day = 1 + off + (nth - 1) * 7;
    if (day > daysInMonth(y, m)) return null;
    return new Date(Date.UTC(y, m, day));
  }

  /* Generate original occurrence dates (keys) of a series, in order, up to limitKey / count. */
  function occurrenceDates(startKey, rule, limitKey) {
    var start = parseKey(startKey);
    var out = [];
    if (!start || !rule) return out;
    var until = rule.until && (!limitKey || rule.until < limitKey) ? rule.until : limitKey;
    var count = rule.count || Infinity;
    var i, k = 0;
    if (rule.freq === 'daily') {
      for (i = 0; i < MAX_ITER; i++) {
        var d = addDays(start, i * rule.interval);
        var key = toKey(d);
        if (until && key > until) break;
        out.push(key);
        if (out.length >= count) break;
      }
    } else if (rule.freq === 'weekly') {
      var days = rule.byWeekday && rule.byWeekday.length ? rule.byWeekday.slice().sort() : [start.getUTCDay()];
      var weekStart = addDays(start, -start.getUTCDay()); // Sunday of start week
      outer: for (i = 0; i < MAX_ITER; i++) {
        var ws = addDays(weekStart, i * 7 * rule.interval);
        if (until && toKey(ws) > until) break;
        for (var j = 0; j < days.length; j++) {
          var dd = addDays(ws, days[j]);
          var kk = toKey(dd);
          if (kk < startKey) continue;
          if (until && kk > until) break outer;
          out.push(kk);
          if (out.length >= count) break outer;
        }
      }
    } else if (rule.freq === 'monthly') {
      var y0 = start.getUTCFullYear(), m0 = start.getUTCMonth();
      for (i = 0; i < MAX_ITER; i++) {
        var mm = m0 + i * rule.interval;
        var y = y0 + Math.floor(mm / 12), m = mm % 12;
        var occ = null;
        if (rule.monthlyMode === 'nthWeekday') {
          occ = nthWeekdayOfMonth(y, m, rule.nth, isNaN(rule.weekday) ? start.getUTCDay() : rule.weekday);
        } else {
          var dom = start.getUTCDate();
          if (dom <= daysInMonth(y, m)) occ = new Date(Date.UTC(y, m, dom));
        }
        var monthFirst = toKey(new Date(Date.UTC(y, m, 1)));
        if (until && monthFirst > until) break;
        if (!occ) continue;
        var key2 = toKey(occ);
        if (key2 < startKey) continue;
        if (until && key2 > until) break;
        out.push(key2);
        if (out.length >= count) break;
      }
    }
    return out;
  }

  function lastPossibleDate(startKey, rule) {
    rule = normalizeRule(rule);
    if (!rule) return startKey;
    if (rule.until) return rule.until;
    if (rule.count) {
      var all = occurrenceDates(startKey, rule, null);
      return all.length ? all[all.length - 1] : startKey;
    }
    return null;
  }

  /* Expand one event into instances overlapping [rangeStart, rangeEnd] (keys, inclusive). */
  function expandEvent(ev, rangeStart, rangeEnd) {
    var rule = normalizeRule(ev.recurrence);
    if (!rule) {
      if (ev.date && ev.date >= rangeStart && ev.date <= rangeEnd) return [ev];
      return [];
    }
    // a moved occurrence can land in range from an original date outside it: widen by 62 days
    var rs = parseKey(rangeStart), re = parseKey(rangeEnd);
    var wideStart = rs ? toKey(addDays(rs, -62)) : rangeStart;
    var wideEnd = re ? toKey(addDays(re, 62)) : rangeEnd;
    var dates = occurrenceDates(ev.date, rule, wideEnd);
    var exceptions = ev.exceptions || {};
    var out = [];
    dates.forEach(function (orig) {
      if (orig < wideStart) return;
      var ex = exceptions[orig];
      if (ex && ex.cancelled) return;
      var inst = Object.assign({}, ev);
      inst.seriesId = ev.id;
      inst.occurrenceDate = orig;
      inst.isRecurring = true;
      inst.id = ev.id + '@' + orig;
      inst.date = orig;
      if (ex) {
        Object.keys(ex).forEach(function (k) { if (k !== 'cancelled') inst[k] = ex[k]; });
        inst.isException = true;
      }
      if (inst.date >= rangeStart && inst.date <= rangeEnd) out.push(inst);
    });
    return out;
  }

  function expandAll(events, rangeStart, rangeEnd) {
    var out = [];
    (events || []).forEach(function (ev) { out = out.concat(expandEvent(ev, rangeStart, rangeEnd)); });
    out.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || String(a.time || '').localeCompare(String(b.time || '')); });
    return out;
  }

  function describe(rule, startKey) {
    rule = normalizeRule(rule);
    if (!rule) return '';
    var names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var s = '';
    if (rule.freq === 'daily') s = rule.interval === 1 ? 'Daily' : 'Every ' + rule.interval + ' days';
    if (rule.freq === 'weekly') s = (rule.interval === 1 ? 'Weekly' : 'Every ' + rule.interval + ' weeks') +
      (rule.byWeekday && rule.byWeekday.length ? ' on ' + rule.byWeekday.map(function (d) { return names[d]; }).join(', ') : '');
    if (rule.freq === 'monthly') {
      var nthNames = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', '-1': 'last' };
      s = (rule.interval === 1 ? 'Monthly' : 'Every ' + rule.interval + ' months');
      if (rule.monthlyMode === 'nthWeekday') s += ' on the ' + (nthNames[rule.nth] || rule.nth) + ' ' + names[rule.weekday];
      else if (startKey) s += ' on day ' + parseInt(startKey.slice(8), 10);
    }
    if (rule.until) s += ', until ' + rule.until;
    else if (rule.count) s += ', ' + rule.count + ' times';
    return s;
  }

  var api = {
    normalizeRule: normalizeRule, occurrenceDates: occurrenceDates, expandEvent: expandEvent,
    expandAll: expandAll, lastPossibleDate: lastPossibleDate, describe: describe, parseKey: parseKey, toKey: toKey
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TBCRecurrence = api;
})(typeof window !== 'undefined' ? window : globalThis);

})(recurrenceModule);
function loadRecurrence() { return recurrenceModule.exports && recurrenceModule.exports.expandEvent ? recurrenceModule.exports : null; }

// Public feed time: the app stores `time` as "HH:MM" (from <input type=time>) or null.
// Accept a few legacy shapes defensively: "H:MM", "H:MM AM/PM", or a Firestore timestamp /
// ISO datetime (converted to America/Chicago wall time). Anything else is treated as no time.
function publicEventTime(ev) {
  const raw = ev.time;
  if (typeof raw === 'string') {
    const s = raw.trim();
    let m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp]\.?[Mm]\.?)?$/.exec(s);
    if (m) {
      let h = parseInt(m[1], 10);
      const mi = parseInt(m[2], 10);
      if (m[3]) {
        const pm = /^[Pp]/.test(m[3]);
        if (h < 1 || h > 12) return null;
        h = (h % 12) + (pm ? 12 : 0);
      }
      if (h > 23 || mi > 59) return null;
      return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
    }
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return chicagoHHMM(s);
    return null;
  }
  if (raw && typeof raw === 'object' && typeof raw.toDate === 'function') return chicagoHHMM(raw.toDate().toISOString());
  // Legacy alternate field names, only used when `time` is absent.
  if (raw === undefined) {
    for (const f of ['startTime', 'start']) {
      if (typeof ev[f] === 'string' && ev[f]) { const t = publicEventTime({ time: ev[f] }); if (t) return t; }
    }
  }
  return null;
}
function chicagoHHMM(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const p = chicagoPartsSafe(d);
  return p;
}
function chicagoPartsSafe(d) {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hour12: false });
  return fmt.format(d).replace(/^24:/, '00:');
}

function publicSafeEvent(ev) {
  // Only non-personal fields are exposed publicly.
  const time = publicEventTime(ev);
  const out = {
    id: ev.id,
    title: ev.title || ev.groupName || 'Church event',
    date: ev.date || '',
    time: time,
    // No stored time (null or absent) means the event has no set time; the app shows no time for it.
    allDay: time === null,
    ministry: ev.ministry || 'Whole Church',
    description: ev.description || ''
  };
  // Optional schedule fields, only if the event stores them (never names/uids/assignments/notes).
  if (typeof ev.location === 'string' && ev.location) out.location = ev.location;
  if (typeof ev.start === 'string' && ev.start) out.start = ev.start;
  if (typeof ev.end === 'string' && ev.end) out.end = ev.end;
  if (typeof ev.endTime === 'string' && ev.endTime) out.endTime = ev.endTime;
  if (typeof ev.recurEnd === 'string' && ev.recurEnd) out.recurEnd = ev.recurEnd;
  if (ev.recurrence && typeof ev.recurrence === 'object') {
    // Whitelist the recurrence rule fields only.
    const rec = {};
    ['freq', 'interval', 'byWeekday', 'monthlyMode', 'nth', 'weekday', 'until', 'count'].forEach(f => { if (ev.recurrence[f] !== undefined) rec[f] = ev.recurrence[f]; });
    out.recurrence = rec;
  }
  if (ev.exceptions && typeof ev.exceptions === 'object') {
    const ex = {};
    Object.keys(ev.exceptions).forEach(k => {
      const e = ev.exceptions[k] || {};
      ex[k] = { cancelled: !!e.cancelled };
      // Only public-safe display overrides. A per-occurrence `public` (legacy) is dropped:
      // occurrences always follow the series doc's explicit public flag.
      ['date', 'time', 'title', 'description'].forEach(f => { if (typeof e[f] === 'string' || e[f] === null) { if (e[f] !== undefined) ex[k][f] = e[f]; } });
    });
    out.exceptions = ex;
  }
  // Every event returned here passed isPublicEvent (public === true).
  out.public = true;
  return out;
}
// Matches firestore.rules isPublicEvent(): only an explicit public == true is public.
// Legacy Whole Church events without the flag stay private until an admin marks them public.
// Also exclude QA/loadtest fixtures (explicit loadtest field or LOADTEST title prefix) so test
// events never leak onto the public website calendar before or after launch.
function isLoadtestEvent(ev) {
  if (!ev) return false;
  if (ev.loadtest) return true;
  if (typeof ev.title === 'string' && /^LOADTEST\b/i.test(ev.title.trim())) return true;
  return false;
}
function isPublicEvent(ev) {
  return ev.public === true && !isLoadtestEvent(ev);
}

// ?view=series: one entry per stored event doc (series are NOT expanded; clients such as
// events.html used to expand 'recurrence' themselves). Order: date ascending, then untimed (all-day)
// events first, then time ascending, then title, then id, so the order is stable.
// Dedupe only removes the same doc id listed twice (e.g. overlapping pages). Separate docs that
// happen to share a title, date and rule are distinct events and are all kept.
function publicSeriesFeed(rows) {
  const seen = new Set();
  const events = [];
  rows.filter(isPublicEvent).forEach(ev => {
    if (seen.has(ev.id)) return;
    seen.add(ev.id);
    events.push(publicSafeEvent(ev));
  });
  events.sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.time || '').localeCompare(String(b.time || '')) ||
    String(a.title).localeCompare(String(b.title)) ||
    String(a.id).localeCompare(String(b.id)));
  return events;
}

// Default feed (Dec 22, 2026, approved by the orchestrator): one entry per upcoming OCCURRENCE from
// today through today + 90 days, by America/Chicago calendar date. Past one-off events are dropped.
// Recurring series are expanded with the embedded recurrence module: cancelled occurrences are
// omitted and moved occurrences appear on their new date with their overrides. Occurrence entries
// carry no recurrence/exceptions/recurEnd, so a client that expands series itself (events.html)
// treats them as plain events and cannot expand them twice. Same public === true filter, same
// same-doc-id dedupe, same time normalization and same sort as the series view.
const PUBLIC_FEED_DAYS = 90;
function addDaysKey(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}
function chicagoTodayKey(now) {
  const p = chicagoParts(now || new Date());
  return p.year + '-' + p.month + '-' + p.day;
}
function publicOccurrenceFeed(rows, now) {
  const from = chicagoTodayKey(now);
  const to = addDaysKey(from, PUBLIC_FEED_DAYS);
  const R = loadRecurrence();
  const seen = new Set();
  const out = [];
  rows.filter(isPublicEvent).forEach(ev => {
    if (seen.has(ev.id)) return;
    seen.add(ev.id);
    if (!ev.date) return;
    const safe = publicSafeEvent(ev);
    const isSeries = !!(R && ev.recurrence && typeof ev.recurrence === 'object' && R.normalizeRule(ev.recurrence));
    if (!isSeries) {
      if (safe.date >= from && safe.date <= to) out.push(safe);
      return;
    }
    // Expand the public-safe copy, so exception overrides pass through the same whitelist.
    R.expandEvent(Object.assign({}, safe, { id: ev.id }), from, to).forEach(inst => {
      const o = {
        id: ev.id + '@' + inst.occurrenceDate,
        seriesId: ev.id,
        occurrenceDate: inst.occurrenceDate,
        isRecurring: true,
        title: inst.title || ev.groupName || 'Church event',
        date: inst.date,
        time: publicEventTime(inst),
        ministry: inst.ministry || 'Whole Church',
        description: inst.description || ''
      };
      o.allDay = o.time === null;
      ['location', 'start', 'end', 'endTime'].forEach(f => { if (safe[f] !== undefined) o[f] = safe[f]; });
      if (inst.isException) o.isException = true;
      o.public = true;
      out.push(o);
    });
  });
  out.sort((a, b) =>
    String(a.date).localeCompare(String(b.date)) ||
    String(a.time || '').localeCompare(String(b.time || '')) ||
    String(a.title).localeCompare(String(b.title)) ||
    String(a.id).localeCompare(String(b.id)));
  return { events: out, from, to };
}

function publicFeedResponse(rows, url, now) {
  if (url && url.searchParams.get('view') === 'series') {
    return { ok: true, configured: true, view: 'series', events: publicSeriesFeed(rows) };
  }
  const r = publicOccurrenceFeed(rows, now);
  return { ok: true, configured: true, view: 'occurrences', from: r.from, to: r.to, days: PUBLIC_FEED_DAYS, events: r.events };
}

async function handlePublicEvents(request, env, url) {
  const publicCors = corsHeaders(request, { publicRead: true }, env);
  if (!env.FCM_SERVICE_ACCOUNT) {
    try {
      const rows = await fsRunQuery({
        from: [{ collectionId: 'events' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'public' },
            op: 'EQUAL',
            value: { booleanValue: true }
          }
        }
      }, null);
      return json(publicFeedResponse(rows, url), 200, 'public, max-age=60', publicCors);
    } catch (err) {
      if (err && (err.status === 401 || err.status === 403)) {
        return json({ ok: true, configured: false, events: [], reason: 'Server credentials not configured; public reads need firestore.rules to allow public events' }, 200, null, publicCors);
      }
      // F-3: generic error body; details only in the log.
      console.error('public events failed', err && err.message);
      return json({ ok: false, error: 'public events failed' }, 502, null, publicCors);
    }
  }
  let sa;
  try { sa = JSON.parse(env.FCM_SERVICE_ACCOUNT); } catch (e) { return json({ ok: false, error: 'Server credentials invalid' }, 500, null, publicCors); }
  try {
    const tok = await getServiceAccountToken(sa);
    const all = await fsListAll('events', tok);
    return json(publicFeedResponse(all, url), 200, 'public, max-age=60', publicCors);
  } catch (err) {
    // F-3: generic error body; details only in the log.
    console.error('public events failed', err && err.message);
    return json({ ok: false, error: 'public events failed' }, 502, null, publicCors);
  }
}

/* Reminders: users/{uid}.reminderPrefs = { enabled, allPublic, ministries:[], eventIds:[], offsets:[1440, 60] }
 * Idempotency: pushReminderLog/{eventId_occurrenceDate_offset_uid} is create-only (Firestore precondition exists=false). */
function chicagoParts(date) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = {};
  fmt.formatToParts(date).forEach(x => { p[x.type] = x.value; });
  return p;
}
function chicagoToUtcMs(dateKey, timeStr) {
  // find UTC ms whose Chicago wall time equals dateKey + timeStr
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mi] = (timeStr || '09:00').split(':').map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mi);
  for (let i = 0; i < 3; i++) {
    const p = chicagoParts(new Date(guess));
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute);
    const diff = Date.UTC(y, m - 1, d, hh, mi) - asUtc;
    if (!diff) break;
    guess += diff;
  }
  return guess;
}

async function fsCreate(path, fields, tok) {
  // create only if absent
  const docId = path.split('/').pop();
  const coll = path.split('/').slice(0, -1).join('/');
  const res = await fetch(FS_BASE + '/' + (coll ? coll : '') + '?documentId=' + encodeURIComponent(docId), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields })
  });
  return res.ok;
}

async function runEventReminders(env, scheduledTime) {
  const started = new Date(scheduledTime || Date.now());
  if (!env.FCM_SERVICE_ACCOUNT) {
    console.log('event reminders skipped: FCM_SERVICE_ACCOUNT not set', started.toISOString());
    return { configured: false, sent: 0 };
  }
  const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT);
  const tok = await getServiceAccountToken(sa);
  const compat = String(env.PUSH_COMPAT_MODE || '').toLowerCase() === 'true';
  const R = loadRecurrence();
  const nowMs = started.getTime();
  const todayKey = (() => { const p = chicagoParts(started); return p.year + '-' + p.month + '-' + p.day; })();
  const horizonKey = (() => { const p = chicagoParts(new Date(nowMs + 3 * 86400000)); return p.year + '-' + p.month + '-' + p.day; })();

  const [events, users] = await Promise.all([fsListAll('events', tok), fsListAll('users', tok)]);
  const subs = users.filter(u => isApproved(u) && u.reminderPrefs && u.reminderPrefs.enabled);
  if (!subs.length) return { configured: true, sent: 0, subscribers: 0 };

  let instances = [];
  events.forEach(ev => {
    if (!ev.date) return;
    // Occurrences take the public flag from the series doc only; a per-occurrence
    // exceptions[date].public (legacy) must not change it.
    if (R && ev.recurrence) instances = instances.concat(R.expandEvent(ev, todayKey, horizonKey).map(i => Object.assign({}, i, { seriesId: ev.id, public: ev.public })));
    else if (ev.date >= todayKey && ev.date <= horizonKey) instances.push(Object.assign({}, ev, { seriesId: ev.id, occurrenceDate: ev.date }));
  });

  let sent = 0, skipped = 0, failed = 0;
  const tokenCache = {};
  for (const inst of instances) {
    const startMs = chicagoToUtcMs(inst.date, inst.time || '09:00');
    for (const u of subs) {
      const prefs = u.reminderPrefs || {};
      const wants = (prefs.allPublic && isPublicEvent(inst)) ||
        (Array.isArray(prefs.eventIds) && prefs.eventIds.includes(inst.seriesId)) ||
        (Array.isArray(prefs.ministries) && prefs.ministries.includes(inst.ministry || 'Whole Church'));
      if (!wants) continue;
      const offsets = Array.isArray(prefs.offsets) && prefs.offsets.length ? prefs.offsets : [1440];
      for (const offRaw of offsets) {
        const off = parseInt(offRaw, 10);
        if (!(off > 0)) continue;
        const fireAt = startMs - off * 60000;
        // fire if the reminder time falls in (now - 15 min, now]; cron runs every 15 minutes
        if (!(fireAt <= nowMs && fireAt > nowMs - 15 * 60000)) continue;
        if (startMs <= nowMs) continue;
        const logId = [inst.seriesId, inst.occurrenceDate || inst.date, off, u.id].join('_').replace(/[^A-Za-z0-9_\-]/g, '-');
        const created = await fsCreate('pushReminderLog/' + logId, {
          eventId: { stringValue: String(inst.seriesId) },
          occurrenceDate: { stringValue: String(inst.occurrenceDate || inst.date) },
          offsetMinutes: { integerValue: String(off) },
          uid: { stringValue: String(u.id) },
          sentAt: { timestampValue: new Date().toISOString() }
        }, tok);
        if (!created) { skipped++; continue; }
        if (!tokenCache[u.id]) tokenCache[u.id] = await tokensForUser(u.id, tok, compat, u);
        const when = off >= 1440 ? (Math.round(off / 1440) + ' day' + (off >= 2880 ? 's' : '') + ' away') : (off >= 60 ? Math.round(off / 60) + ' hour' + (off >= 120 ? 's' : '') + ' away' : off + ' min away');
        for (const t of tokenCache[u.id]) {
          const r = await sendFcm(tok, {
            token: t.token,
            notification: { title: 'Reminder: ' + (inst.title || inst.groupName || 'Church event'), body: when + (inst.date ? ' · ' + inst.date : '') + (inst.time ? ' ' + inst.time : '') },
            data: { link: '/events.html', kind: 'reminder' },
            webpush: { fcm_options: { link: '/events.html' } }
          });
          if (r.ok) sent++;
          else {
            failed++;
            if (isDeadTokenResult(r)) await pruneToken(t, tok, compat);
          }
        }
      }
    }
  }
  const summary = { configured: true, subscribers: subs.length, instances: instances.length, sent, skipped, failed };
  console.log('event reminders', JSON.stringify(summary));
  return summary;
}
