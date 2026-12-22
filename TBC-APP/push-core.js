// Shared push helpers (pure, no I/O) used by the Worker and by unit tests.
// Loaded by worker.js with a static import, so Wrangler bundles it.

export const WHOLE_CHURCH = 'Whole Church';

export function roleOfUser(u) { return String((u && u.role) || '').toLowerCase(); }

// Security L1: only an explicit approved === true counts (admins included).
export function approvedUser(u) { return !!u && u.approved === true; }

export function eventMinistryOf(ev) {
  const m = ev && typeof ev.ministry === 'string' ? ev.ministry.trim() : '';
  return m || WHOLE_CHURCH;
}

// Only admins and leaders of the event's own ministry may announce it (leadership is per group).
export function canAnnounceEvent(sender, ev) {
  if (!approvedUser(sender)) return false;
  if (roleOfUser(sender) === 'admin') return true;
  const leaderOf = Array.isArray(sender.leaderOf) ? sender.leaderOf : [];
  return leaderOf.includes(eventMinistryOf(ev));
}

// Approved members of the event's ministry; every approved member for Whole Church events.
// The sender (the leader who saved it) is not notified of their own change.
export function eventAudience(users, ev, senderUid) {
  const ministry = eventMinistryOf(ev);
  const whole = ministry === WHOLE_CHURCH;
  return (users || []).filter(u => {
    if (!approvedUser(u)) return false;
    if (senderUid && u.id === senderUid) return false;
    if (whole) return true;
    return Array.isArray(u.ministries) && u.ministries.includes(ministry);
  }).map(u => u.id);
}

// One entry per distinct token, keeping the first occurrence.
export function dedupeTokens(list) {
  const seen = new Set();
  const out = [];
  (list || []).forEach(t => {
    if (!t || !t.token || seen.has(t.token)) return;
    seen.add(t.token);
    out.push(t);
  });
  return out;
}

// True when FCM says the registration token is gone (HTTP 404, NOT_FOUND, or UNREGISTERED).
export function isDeadTokenResult(r) {
  if (!r || r.ok) return false;
  if (r.status === 404) return true;
  const err = r.error || {};
  if (err.status === 'NOT_FOUND' || err.status === 'UNREGISTERED') return true;
  const details = Array.isArray(err.details) ? err.details : [];
  return details.some(d => d && (d.errorCode === 'UNREGISTERED' || d.errorCode === 'NOT_FOUND'));
}

export function bytesToB64urlStr(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function pemToPkcs8Buf(pem) {
  const body = String(pem).replace(/-----BEGIN [^-]+-----/, '').replace(/-----END [^-]+-----/, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SA_SCOPES = 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore';

// Builds and signs the RS256 JWT assertion for the service-account OAuth flow (WebCrypto).
export async function buildServiceAccountJwt(sa, nowSec) {
  const now = Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const header = bytesToB64urlStr(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = bytesToB64urlStr(enc.encode(JSON.stringify({
    iss: sa.client_email,
    scope: SA_SCOPES,
    aud: GOOGLE_TOKEN_URL,
    iat: now,
    exp: now + 3600
  })));
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8Buf(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(header + '.' + claims));
  return header + '.' + claims + '.' + bytesToB64urlStr(sig);
}

// Simple sliding-window limiter kept in Worker memory (per isolate).
export function createRateLimiter(limit, windowMs) {
  const hits = new Map();
  return function allow(key, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const recent = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (recent.length >= limit) { hits.set(key, recent); return false; }
    recent.push(now);
    hits.set(key, recent);
    // P-3 follow-up: when the map grows past 5000 keys, drop only entries whose hits have all
    // expired, so active counters are not reset.
    if (hits.size > 5000) {
      for (const [k, times] of hits) {
        if (k !== key && !times.some(t => now - t < windowMs)) hits.delete(k);
      }
    }
    return true;
  };
}

// Security P-1: same rule as firestore.rules canUseRoom(room): admin, or approved and
// (Whole Church, or the room is in ministries, or the room is in leaderOf).
export function canUseRoom(u, room) {
  if (!approvedUser(u)) return false;
  if (roleOfUser(u) === 'admin') return true;
  if (room === WHOLE_CHURCH) return true;
  const mins = Array.isArray(u.ministries) ? u.ministries : [];
  const leads = Array.isArray(u.leaderOf) ? u.leaderOf : [];
  return mins.includes(room) || leads.includes(room);
}

// Security P-7: compares two secrets without leaking how much matched through timing.
// Both are hashed first so the compared values always have the same length.
export async function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a == null ? '' : a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b == null ? '' : b)))
  ]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Milliseconds for a Firestore timestamp (decoded as an ISO string), or NaN.
export function timestampMs(v) {
  if (v == null) return NaN;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Date.parse(v);
  if (typeof v === 'object' && typeof v.toMillis === 'function') return v.toMillis();
  return NaN;
}
