/**
 * Cloudflare Worker: static assets + YouTube API proxy + Webster 1828 proxy
 * Secrets: YOUTUBE_API_KEY, FCM_SERVICE_ACCOUNT (set with wrangler secret / Cloudflare dashboard, not in git)
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Health check — confirms this worker.js is the active entrypoint
    if (url.pathname === '/api/health') {
      return json({ ok: true, worker: 'tbc-app', hasAssets: !!env.ASSETS }, 200);
    }

    if (url.pathname.startsWith('/api/youtube/')) {
      return proxyYouTube(url, env);
    }

    if (url.pathname === '/api/webster1828' || url.pathname.startsWith('/api/webster1828/')) {
      return proxyWebster1828(url);
    }

    if (url.pathname === '/api/push/send') {
      return handlePushSend(request, env);
    }
    if (url.pathname === '/api/push/status') {
      return json({ ok: true, configured: !!env.FCM_SERVICE_ACCOUNT, compatMode: String(env.PUSH_COMPAT_MODE || '').toLowerCase() === 'true' }, 200);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};

async function proxyWebster1828(url) {
  let word = (url.searchParams.get('word') || '').trim();
  if (!word && url.pathname.startsWith('/api/webster1828/')) {
    word = decodeURIComponent(url.pathname.replace(/^\/api\/webster1828\/?/, '') || '');
  }
  word = word.replace(/[^a-zA-Z'\-\s]/g, ' ').trim().split(/\s+/)[0] || '';
  if (!word || word.length > 40) {
    return json({ error: 'Missing or invalid word' }, 400);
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
        200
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
      'public, max-age=86400'
    );
  } catch (err) {
    return json(
      { word: word, found: false, error: err.message || 'Webster proxy failed' },
      502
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

async function proxyYouTube(url, env) {
  const key = env.YOUTUBE_API_KEY;
  if (!key) {
    return json(
      {
        error: {
          message:
            'YouTube API key is not configured on the server. Add YOUTUBE_API_KEY in Cloudflare Worker secrets.'
        }
      },
      500
    );
  }

  const resource = url.pathname.replace(/^\/api\/youtube\/?/, '').split('/')[0];
  const allowed = new Set(['search', 'videos', 'channels', 'playlistItems']);
  if (!resource || !allowed.has(resource)) {
    return json({ error: { message: 'Invalid YouTube API path' } }, 400);
  }

  const gUrl = new URL('https://www.googleapis.com/youtube/v3/' + resource);
  url.searchParams.forEach((value, name) => {
    if (name.toLowerCase() === 'key') return;
    gUrl.searchParams.set(name, value);
  });
  gUrl.searchParams.set('key', key);

  try {
    const res = await fetch(gUrl.toString(), {
      headers: { Accept: 'application/json' }
    });
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': res.ok ? 'public, max-age=120' : 'no-store'
      }
    });
  } catch (err) {
    return json(
      { error: { message: err.message || 'YouTube proxy failed' } },
      502
    );
  }
}

function json(obj, status, cache) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': cache || 'no-store',
      'Access-Control-Allow-Origin': '*'
    }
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
  const now = Math.floor(Date.now() / 1000);
  const header = bytesToB64url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = bytesToB64url(new TextEncoder().encode(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })));
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(header + '.' + claims));
  const assertion = header + '.' + claims + '.' + bytesToB64url(sig);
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
async function fsRunQuery(structuredQuery, tok) {
  const res = await fetch(FS_BASE + ':runQuery', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery })
  });
  if (!res.ok) throw new Error('Firestore query failed: ' + res.status);
  const rows = await res.json();
  return rows.filter(r => r.document).map(r => fsDoc(r.document));
}
async function fsDelete(path, tok) {
  await fetch(FS_BASE + '/' + path, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } }).catch(() => {});
}

function isApproved(u) { return !!u && u.approved !== false; }
function roleOf(u) { return String((u && u.role) || '').toLowerCase(); }

async function tokensForUser(uid, tok, compat, userDoc) {
  if (compat) {
    const u = userDoc || await fsGet('users/' + uid, tok);
    const map = (u && u.fcmTokens) || {};
    return Object.keys(map).map(id => ({ token: map[id] && map[id].token, path: null, uid, id })).filter(t => t.token);
  }
  const docs = await fsListAll('users/' + uid + '/fcmTokens', tok);
  return docs.map(d => ({ token: d.token, path: 'users/' + uid + '/fcmTokens/' + d.id, uid })).filter(t => t.token);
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

async function handlePushSend(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  }
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);

  const authz = request.headers.get('Authorization') || '';
  const idToken = authz.startsWith('Bearer ') ? authz.slice(7) : '';
  let claims = null;
  try { claims = await verifyFirebaseIdToken(idToken); } catch (e) { claims = null; }
  if (!claims) return json({ ok: false, error: 'Invalid or missing Firebase ID token' }, 401);
  const senderUid = claims.sub;

  let body = {};
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid JSON' }, 400); }
  const kind = String(body.kind || '');
  if (!['dm', 'chat', 'event'].includes(kind)) return json({ ok: false, error: 'Unknown kind' }, 400);

  if (!env.FCM_SERVICE_ACCOUNT) {
    return json({ ok: true, configured: false, sent: 0, reason: 'FCM_SERVICE_ACCOUNT secret is not set' }, 200);
  }
  let sa;
  try { sa = JSON.parse(env.FCM_SERVICE_ACCOUNT); } catch (e) { return json({ ok: false, configured: false, error: 'FCM_SERVICE_ACCOUNT is not valid JSON' }, 500); }

  const compat = String(env.PUSH_COMPAT_MODE || '').toLowerCase() === 'true';
  try {
    const tok = await getServiceAccountToken(sa);
    const sender = await fsGet('users/' + senderUid, tok);
    if (!isApproved(sender)) return json({ ok: false, error: 'Sender is not an approved member' }, 403);
    const senderName = (sender && (sender.name || sender.email)) || 'A member';

    let recipients = [];
    let title = 'TBC Church App', text = '', link = '/index.html';

    if (kind === 'dm') {
      const toUid = String(body.toUid || '');
      const cid = String(body.cid || '');
      if (!toUid || !cid || cid !== [senderUid, toUid].sort().join('__')) return json({ ok: false, error: 'Bad conversation' }, 400);
      // confirm a message from this sender exists in the thread (prevents spoofed pushes)
      let exists = false;
      if (compat) {
        const m = await fsGet('messages/' + encodeURIComponent(String(body.messageId || '')), tok);
        exists = !!m && m.kind === 'dm' && m.senderId === senderUid && m.cid === cid;
      } else {
        const m = await fsGet('conversations/' + encodeURIComponent(cid) + '/messages/' + encodeURIComponent(String(body.messageId || '')), tok);
        exists = !!m && m.senderId === senderUid;
      }
      if (!exists) return json({ ok: false, error: 'Message not found' }, 404);
      recipients = [toUid];
      title = senderName;
      text = 'Sent you a message';
      link = '/messages.html?to=' + encodeURIComponent(senderUid);
    } else if (kind === 'chat') {
      const room = String(body.room || '');
      if (!PUSH_ROOMS.includes(room)) return json({ ok: false, error: 'Unknown room' }, 400);
      const users = await fsRunQuery({ from: [{ collectionId: 'users' }], where: { fieldFilter: { field: { fieldPath: 'approved' }, op: 'EQUAL', value: { booleanValue: true } } } }, tok);
      recipients = users.filter(u => {
        if (u.id === senderUid) return false;
        if (room === 'Whole Church' || roleOf(u) === 'admin') return true;
        return Array.isArray(u.ministries) && u.ministries.includes(room);
      }).map(u => u.id);
      title = room + (body.prayer ? ' · Prayer request' : '');
      text = senderName + (body.prayer ? ' posted a prayer request' : ' posted in ' + room);
      link = '/chat-room.html?room=' + encodeURIComponent(room);
    } else if (kind === 'event') {
      const ev = await fsGet('events/' + encodeURIComponent(String(body.eventId || '')), tok);
      if (!ev) return json({ ok: false, error: 'Event not found' }, 404);
      const isAdmin = roleOf(sender) === 'admin';
      const leaderOf = Array.isArray(sender.leaderOf) ? sender.leaderOf : [];
      if (!isAdmin && !(roleOf(sender) === 'leader' && leaderOf.includes(ev.ministry)) && ev.createdByUid !== senderUid) {
        return json({ ok: false, error: 'Not allowed to announce this event' }, 403);
      }
      const users = await fsRunQuery({ from: [{ collectionId: 'users' }], where: { fieldFilter: { field: { fieldPath: 'approved' }, op: 'EQUAL', value: { booleanValue: true } } } }, tok);
      recipients = users.filter(u => {
        if (u.id === senderUid) return false;
        if (!ev.ministry || ev.ministry === 'Whole Church' || roleOf(u) === 'admin') return true;
        return Array.isArray(u.ministries) && u.ministries.includes(ev.ministry);
      }).map(u => u.id);
      title = 'New event: ' + (ev.title || ev.groupName || 'Church event');
      text = (ev.ministry || '') + (ev.date ? ' · ' + ev.date : '') + (ev.recurrence ? ' (repeats)' : '');
      link = '/calendar.html';
    }

    let sent = 0, failed = 0, pruned = 0;
    const targets = [];
    for (const uid of recipients.slice(0, 500)) {
      const ts = await tokensForUser(uid, tok, compat);
      ts.forEach(t => targets.push(t));
    }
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
        const code = r.error && (r.error.status || '');
        if (r.status === 404 || code === 'NOT_FOUND' || code === 'UNREGISTERED') {
          if (t.path) { await fsDelete(t.path, tok); pruned++; }
          else if (compat && t.id) {
            // prune dead token from the user's map
            const mask = 'updateMask.fieldPaths=' + encodeURIComponent('fcmTokens.' + t.id);
            await fetch(FS_BASE + '/users/' + t.uid + '?' + mask, {
              method: 'PATCH', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: {} })
            }).catch(() => {});
            pruned++;
          }
        }
      }
    }
    return json({ ok: true, configured: true, recipients: recipients.length, targets: targets.length, sent, failed, pruned }, 200);
  } catch (err) {
    return json({ ok: false, configured: true, error: err.message || 'push failed' }, 502);
  }
}
