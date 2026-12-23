/* Soul winning research access. No search, social, or listing calls live here.
   Rate limits: in-memory fixed window, 30 requests per minute per user and per IP.
   The window lives in the Worker isolate, so each isolate counts separately. */
import { constantTimeEqual, createRateLimiter } from './push-core.js';

const PROJECT_ID = 'tbc-app-60125';
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const SOURCE_KINDS = new Set(['public_social', 'public_listing']);
const CLOCK_SKEW_SEC = 60;
const MINOR_WORDS = [
  'children', 'child', 'kid', 'kids', 'kiddo', 'kiddos', 'minor', 'minors', 'teen', 'teens',
  'teenage', 'teenager', 'teenagers', 'tween', 'tweens', 'toddler', 'toddlers', 'infant', 'infants',
  'baby', 'babies', 'newborn', 'newborns', 'grandchild', 'grandchildren', 'grandkid', 'grandkids',
  'juvenile', 'juveniles', 'youth', 'youths', 'youngster', 'youngsters', 'adolescent', 'adolescents',
  'schoolchild', 'schoolchildren', 'underage', 'preschool', 'elementary', 'son', 'sons', 'daughter', 'daughters',
  'preteen', 'preteens', 'schooler', 'schoolers', 'sixteen', 'seventeen', 'kidz', 'kiddie', 'kiddies',
  'highschooler', 'highschoolers', 'student', 'students', 'junior', 'juniors', 'senior', 'seniors',
  'daycare', 'daycares', 'nursery', 'nurseries', 'schoolboy', 'schoolboys', 'schoolgirl', 'schoolgirls',
  'fifteen', 'prek',
];
const MINOR_PHRASES = [
  'teen ager', 'middle school', 'middle schooler', 'middle schoolers', 'high school', 'junior high', 'grade school',
  'little ones', 'under 18', 'under eighteen', 'pre teen', 'pre teens', 'sweet 16', 'sweet sixteen',
  'young boy', 'young boys', 'young girl', 'young girls', 'pre k',
];
const ADULT_PHRASES = [
  "children's mercy",
  'childrens mercy',
  'teen challenge',
  'son in law',
  'daughter in law',
  'youth pastor',
  'youth leader',
  'high school teacher',
  'elementary teacher',
];
const LOOKALIKE = {
  '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0443': 'y', '\u0445': 'x', '\u043a': 'k', '\u0456': 'i', '\u0442': 't',
  '\u03bf': 'o', '\u03b1': 'a', '\u03b5': 'e', '\u03b9': 'i', '\u03ba': 'k', '\u03bd': 'v', '\u03c1': 'p', '\u03c4': 't', '\u03c5': 'y', '\u03c7': 'x',
  '\u1d00': 'a', '\u0299': 'b', '\u1d04': 'c', '\u1d05': 'd', '\u1d07': 'e', '\u0262': 'g', '\u029c': 'h', '\u026a': 'i', '\u1d0a': 'j',
  '\u1d0b': 'k', '\u029f': 'l', '\u1d0d': 'm', '\u0274': 'n', '\u1d0f': 'o', '\u1d18': 'p', '\u0280': 'r', '\ua731': 's', '\u1d1b': 't',
  '\u1d1c': 'u', '\u1d20': 'v', '\u1d21': 'w', '\u028f': 'y', '\u1d22': 'z',
  '\u0251': 'a', '\u0269': 'i', '\u0131': 'i', '\u0263': 'y', '\u014b': 'n',
  '\u01dd': 'e', '\u0259': 'e', '\u0261': 'g', '\u0254': 'o', '\u025b': 'e',
};
const LATIN_LETTER_ALLOW = new Set(['ß', 'æ', 'ø', 'œ', 'đ', 'ł', 'þ', 'ð']);
const AGE_TOKEN = '(?:1[0-7]|[0-9]|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)';
const ORDINAL = '(?:[1-9]|1[0-2])(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth';
const MINOR_AGE = new RegExp(
  '\\b' + AGE_TOKEN + '\\s*-?\\s*year\\s*-?\\s*olds?\\b' +
  '|\\b' + AGE_TOKEN + '\\s+years?\\s+old\\b' +
  '|\\b' + AGE_TOKEN + '\\s*-?\\s*yo\\b' +
  '|\\b' + AGE_TOKEN + '\\s*y\\s*o\\b' +
  '|\\b' + AGE_TOKEN + '\\s*yrs?\\b' +
  '|\\baged\\s+' + AGE_TOKEN + '\\b' +
  '|\\bage\\s*[:=]?\\s*' + AGE_TOKEN + '\\b' +
  '|\\b(?:son|daughter)\\s*\\(\\s*' + AGE_TOKEN + '\\s*\\)' +
  '|\\b(?:' + ORDINAL + ')\\s+grader\\b' +
  '|\\b(?:boy|girl)\\s+of\\s+' + AGE_TOKEN + '\\b',
);
const MINOR_WORD_SET = new Set(MINOR_WORDS);

const userLimit = createRateLimiter(30, 60 * 1000);
const ipLimit = createRateLimiter(30, 60 * 1000);
let jwksCache = { keys: null, expiresAt: 0 };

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

function maxAgeMs(cacheControl) {
  const match = String(cacheControl || '').match(/max-age=(\d+)/i);
  const seconds = match ? Number(match[1]) : 3600;
  return Math.max(0, seconds) * 1000;
}

async function loadJwks(options) {
  const now = options.now || Date.now();
  if (!options.fetchJwks && jwksCache.keys && jwksCache.expiresAt > now) return jwksCache.keys;
  if (options.fetchJwks) {
    const jwks = await options.fetchJwks();
    return (jwks && jwks.keys) || [];
  }
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error('jwks');
  const jwks = await res.json();
  jwksCache = { keys: (jwks && jwks.keys) || [], expiresAt: now + maxAgeMs(res.headers.get('Cache-Control')) };
  return jwksCache.keys;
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
  if (!payload.sub) return null;
  if (!Number.isFinite(payload.exp) || !Number.isFinite(payload.iat) || !Number.isFinite(payload.auth_time)) return null;
  if (payload.exp <= now - CLOCK_SKEW_SEC) return null;
  if (payload.iat > now + CLOCK_SKEW_SEC || payload.auth_time > now + CLOCK_SKEW_SEC) return null;
  const keys = await loadJwks(options);
  const jwk = keys.find((k) => k.kid === header.kid);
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

function mapLookalikes(value) {
  return value.replace(/./gu, (ch) => {
    if (LOOKALIKE[ch]) return LOOKALIKE[ch];
    const cp = ch.codePointAt(0);
    if (cp >= 0x1f130 && cp <= 0x1f149) return String.fromCharCode(97 + cp - 0x1f130);
    if (cp >= 0x1f150 && cp <= 0x1f169) return String.fromCharCode(97 + cp - 0x1f150);
    if (cp >= 0x1f170 && cp <= 0x1f189) return String.fromCharCode(97 + cp - 0x1f170);
    if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return String.fromCharCode(97 + cp - 0x1f1e6);
    return ch;
  });
}

function adultPhrasePattern(phrase) {
  const flexible = phrase === 'son in law' || phrase === 'daughter in law';
  return phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, flexible ? '[\\s-]+' : '\\s+');
}

function stripAdultPhrases(value) {
  let out = value.replace(/[\u2018\u2019]/g, "'");
  ADULT_PHRASES.forEach((phrase) => {
    out = out.replace(new RegExp('\\b' + adultPhrasePattern(phrase) + '\\b', 'g'), ' ');
  });
  return out;
}

function gluedExemptionMinor(value) {
  const text = value.replace(/[\u2018\u2019]/g, "'");
  return ADULT_PHRASES.some((phrase) => {
    const re = new RegExp(adultPhrasePattern(phrase), 'g');
    let match;
    while ((match = re.exec(text))) {
      const before = text.slice(0, match.index);
      const after = text.slice(match.index + match[0].length);
      const left = before.match(/[a-z0-9]+$/);
      const right = after.match(/^[a-z0-9]+/);
      if ((left && minorHit(left[0])) || (right && minorHit(right[0]))) return true;
      if (match[0].length === 0) re.lastIndex += 1;
    }
    return false;
  });
}

function hasUnsupportedLetter(value) {
  for (const ch of value) {
    if (!/\p{L}/u.test(ch)) continue;
    if (/[^\p{Script=Latin}]/u.test(ch)) return true;
    if (!/[A-Za-z]/.test(ch) && !LATIN_LETTER_ALLOW.has(ch)) return true;
  }
  return false;
}

function joinListedFragments(value) {
  const tokens = value.split(' ').filter(Boolean);
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    let joined = '';
    let best = 0;
    for (let j = i; j < tokens.length; j++) {
      joined += tokens[j];
      if (MINOR_WORD_SET.has(joined) && j > i) best = j - i + 1;
    }
    if (best) {
      out.push(tokens.slice(i, i + best).join(''));
      i += best;
    } else {
      out.push(tokens[i]);
      i += 1;
    }
  }
  return out.join(' ');
}

function joinSpacedDigits(value) {
  return value.replace(/\b\d(?:\s+\d)+\b/g, (match) => match.replace(/\s+/g, ''));
}

function normalizeMinorText(text) {
  let value = String(text || '').normalize('NFKC').replace(/\p{Cf}/gu, '');
  value = value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return mapLookalikes(value);
}

function prepareMinorText(text) {
  let value = stripAdultPhrases(normalizeMinorText(text));
  value = value.replace(/!/g, 'i');
  value = value.replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  value = joinListedFragments(value);
  return joinSpacedDigits(value);
}

function leetVariant(value, one) {
  return value.replace(/0/g, 'o').replace(/1/g, one).replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't');
}

function minorHit(value) {
  if (MINOR_AGE.test(value)) return true;
  if (/\bkinder\w*\b/.test(value)) return true;
  if (/\b\d{1,2}(?:st|nd|rd|th)\s+grade\b/.test(value)) return true;
  if (/\b(?:freshman|freshmen|sophomore|sophomores)\b(?:\s+\w+){0,4}\s+(?:school|high)\b/.test(value)) return true;
  if (/\b(?:school|high)\b(?:\s+\w+){0,4}\s+(?:freshman|freshmen|sophomore|sophomores)\b/.test(value)) return true;
  if (MINOR_WORDS.some((word) => new RegExp('\\b' + word + '\\b').test(value))) return true;
  return MINOR_PHRASES.some((phrase) => new RegExp('\\b' + phrase.replace(/ /g, '\\s+') + '\\b').test(value));
}

export function mentionsMinor(text) {
  const normalized = normalizeMinorText(text);
  if (hasUnsupportedLetter(normalized)) return true;
  if (gluedExemptionMinor(normalized)) return true;
  const value = prepareMinorText(text);
  return minorHit(value) || minorHit(leetVariant(value, 'i')) || minorHit(leetVariant(value, 'l'));
}

function decodedSourceUrl(raw) {
  let value = String(raw || '');
  for (let i = 0; i < 10; i++) {
    let next;
    try {
      next = decodeURIComponent(value);
    } catch (e) {
      return i === 0 ? null : value.replace(/\+/g, ' ');
    }
    if (next === value) return value.replace(/\+/g, ' ');
    value = next;
  }
  try {
    if (decodeURIComponent(value) !== value) return null;
  } catch (e) {
    return value.replace(/\+/g, ' ');
  }
  return value.replace(/\+/g, ' ');
}

function ipv4Parts(host) {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
  return parts.map(Number);
}

function parseIpv6(name) {
  let input = name;
  const tail = input.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (tail) {
    const parts = ipv4Parts(tail[2]);
    if (!parts) return null;
    input = tail[1] + ((parts[0] << 8) | parts[1]).toString(16) + ':' + ((parts[2] << 8) | parts[3]).toString(16);
  }
  const halves = input.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - rest.length;
  if (missing < 0 || (halves.length === 2 && missing < 1)) return null;
  const groups = halves.length === 2 ? head.concat(Array(missing).fill('0'), rest) : head;
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
}

function blockedIpv6(name) {
  const groups = parseIpv6(name);
  if (!groups) return true;
  const first = groups[0];
  if (first < 0x2000 || first > 0x3fff) return true;
  if (first === 0x2002) return true;
  if (groups[0] === 0x64 && groups[1] === 0xff9b) return true;
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
  if (first >= 0x3ff0 && first <= 0x3fff) return true;
  if (groups[0] === 0x2001 && groups[1] === 0) return true;
  if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0010) return true;
  return false;
}

function privateHost(host) {
  let name = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  while (name.endsWith('.')) name = name.slice(0, -1);
  if (!name || name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name.endsWith('.internal') || name === 'internal') return true;
  const v4 = ipv4Parts(name);
  if (v4) {
    const [a, b] = v4;
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (!name.includes(':')) return false;
  return blockedIpv6(name);
}

export function safeSourceUrl(raw) {
  if (typeof raw !== 'string' || raw.length < 8 || raw.length > 2048) return false;
  let parsed;
  try { parsed = new URL(raw); } catch (e) { return false; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const decoded = decodedSourceUrl(raw);
  if (decoded == null) return false;
  if (mentionsMinor(raw) || mentionsMinor(decoded)) return false;
  return !privateHost(parsed.hostname);
}

async function readFirestoreDoc(collection, id, idToken, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents/' + collection + '/' + encodeURIComponent(id);
  const res = await doFetch(url, { headers: { Authorization: 'Bearer ' + idToken } });
  if (!res.ok) return null;
  const body = await res.json();
  const fields = (body && body.fields) || {};
  const out = {};
  Object.keys(fields).forEach((key) => { out[key] = firestoreValue(fields[key]); });
  return out;
}

export async function readCallerProfile(uid, idToken, fetchImpl) {
  const fields = await readFirestoreDoc('users', uid, idToken, fetchImpl);
  if (!fields) return null;
  return {
    role: fields.role || '',
    leaderOf: Array.isArray(fields.leaderOf) ? fields.leaderOf : [],
    approved: fields.approved === true,
  };
}

function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

function limited(request, uid, now) {
  if (!ipLimit('ip:' + clientIp(request), now)) return true;
  if (uid && !userLimit('user:' + uid, now)) return true;
  return false;
}

async function requireLeader(request, options) {
  const token = bearer(request);
  let verified = null;
  try {
    verified = await verifyFirebaseIdToken(token, options);
  } catch (e) {
    return { error: json({ error: 'Sign in required' }, 401) };
  }
  if (!verified) return { error: json({ error: 'Sign in required' }, 401) };
  const profile = await readCallerProfile(verified.uid, token, options && options.fetchImpl);
  if (!profile || !profile.approved || !isResearchLeader(profile)) return { error: json({ error: 'Leaders only' }, 403) };
  return { uid: verified.uid, token, profile };
}

function newId(prefix) {
  return prefix + '-' + crypto.randomUUID();
}

function d1Failure(err) {
  const message = String(err && err.message || '');
  if (/constraint|CHECK|UNIQUE|FOREIGN KEY|ABORT|append-only/i.test(message)) {
    return json({ error: 'Conflict' }, 409);
  }
  return json({ error: 'Research store error' }, 500);
}

async function personAllowed(personMetId, houseId, token, fetchImpl) {
  if (!personMetId) return true;
  const person = await readFirestoreDoc('soulWinningPeopleMet', personMetId, token, fetchImpl);
  if (!person) return false;
  if (person.homeHouseId !== houseId) return false;
  if (person.approxAgeGroup === 'teen') return false;
  return true;
}

export async function handleResearch(request, env, options) {
  options = options || {};
  const url = new URL(request.url);
  const db = env && env.SOUL_RESEARCH_DB;
  const now = options.now || Date.now();
  if (!env || env.RESEARCH_ENABLED !== 'true') {
    return json({ error: 'research disabled' }, 503);
  }

  if (url.pathname === '/api/research/requests' && request.method === 'POST') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    if (limited(request, authz.uid, now)) return json({ error: 'Too many requests' }, 429);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON' }, 400); }
    const houseId = String((body && body.houseId) || '');
    if (!houseId) return json({ error: 'houseId required' }, 400);
    const house = await readFirestoreDoc('soulWinningHouses', houseId, authz.token, options.fetchImpl);
    if (!house) return json({ error: 'House not found' }, 400);
    if (body.personMetId && !(await personAllowed(body.personMetId, houseId, authz.token, options.fetchImpl))) {
      return json({ error: 'Person cannot be researched' }, 400);
    }
    return json({ ok: true }, 200);
  }

  if (url.pathname === '/api/research/notes' && request.method === 'POST') {
    const secret = env && env.SOUL_RESEARCH_BOT_TOKEN;
    if (!secret) return json({ error: 'research disabled' }, 503);
    const given = bearer(request);
    if (!given || !(await constantTimeEqual(given, secret))) return json({ error: 'Unauthorized' }, 401);
    if (limited(request, 'bot', now)) return json({ error: 'Too many requests' }, 429);
    if (!db) return json({ error: 'research disabled' }, 503);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON' }, 400); }
    if (!body || body.contains_minor !== false) return json({ error: 'Notes about minors are not allowed' }, 400);
    const houseId = String(body.houseId || '');
    if (!houseId) return json({ error: 'houseId required' }, 400);
    const summary = String(body.summary || '');
    const title = String(body.title || '');
    if (summary.length > 4000 || title.length > 300) return json({ error: 'Note is too long' }, 400);
    if (mentionsMinor(summary) || mentionsMinor(title)) return json({ error: 'Notes about minors are not allowed' }, 400);
    const sources = Array.isArray(body.sources) ? body.sources : [];
    if (!sources.length || sources.length > 20) return json({ error: 'Sources must be public social or public listings' }, 400);
    for (const source of sources) {
      if (!source || !SOURCE_KINDS.has(source.kind) || !safeSourceUrl(source.url)) {
        return json({ error: 'Sources must be public social or public listings' }, 400);
      }
      const sourceTitle = String(source.title || '');
      if (sourceTitle.length > 300 || mentionsMinor(sourceTitle)) return json({ error: 'Notes about minors are not allowed' }, 400);
    }
    const lookupToken = (request.headers.get('X-Firebase-Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!lookupToken) return json({ error: 'House lookup required' }, 400);
    const house = await readFirestoreDoc('soulWinningHouses', houseId, lookupToken, options.fetchImpl);
    if (!house) return json({ error: 'House not found' }, 400);
    const territoryId = body.territoryId ? String(body.territoryId) : '';
    const houseTerritories = Array.isArray(house.territoryIds) ? house.territoryIds : [];
    if (territoryId && houseTerritories.indexOf(territoryId) === -1) return json({ error: 'Territory does not match the house' }, 400);
    if (body.personMetId && !(await personAllowed(body.personMetId, houseId, lookupToken, options.fetchImpl))) {
      return json({ error: 'Person cannot be researched' }, 400);
    }
    const id = String(body.id || newId('note'));
    const stamp = new Date().toISOString();
    const expiresAt = new Date(Date.parse(stamp) + RETENTION_MS).toISOString();
    const statements = [
      db.prepare('INSERT INTO research_notes (id, house_id, territory_id, request_id, address_key, summary, status, contains_minor, created_at, created_by, deleted_at, expires_at, keep_state) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?)')
        .bind(id, houseId, territoryId || null, body.requestId || null, body.addressKey || null, summary, 'draft', stamp, 'bot', expiresAt, 'none'),
    ];
    for (const source of sources) {
      statements.push(db.prepare('INSERT INTO research_sources (id, note_id, kind, url, title, retrieved_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(newId('src'), id, source.kind, String(source.url), source.title || '', stamp));
    }
    statements.push(db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(newId('audit'), 'create', 'bot', id, houseId, stamp, 'bot note'));
    try {
      await db.batch(statements);
    } catch (err) {
      return d1Failure(err);
    }
    return json({ ok: true, id }, 201);
  }

  if (url.pathname === '/api/research/notes' && request.method === 'GET') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    if (limited(request, authz.uid, now)) return json({ error: 'Too many requests' }, 429);
    const houseId = url.searchParams.get('houseId') || '';
    if (!houseId) return json({ error: 'houseId required' }, 400);
    const house = await readFirestoreDoc('soulWinningHouses', houseId, authz.token, options.fetchImpl);
    if (!house) return json({ error: 'House not found' }, 404);
    const houseTerritories = Array.isArray(house.territoryIds) ? house.territoryIds.filter(Boolean) : [];
    let allowed = authz.profile && authz.profile.role === 'admin';
    if (!allowed && !houseTerritories.length && isResearchLeader(authz.profile)) allowed = true;
    if (!allowed) {
      for (const territoryId of houseTerritories) {
        if (await territoryLeader(authz.uid, authz.profile, territoryId, authz.token, options.fetchImpl)) {
          allowed = true;
          break;
        }
      }
    }
    if (!allowed) {
      return json({ error: 'Leaders only' }, 403);
    }
    if (!db) return json({ notes: [], enabled: false, message: 'Research is not enabled yet' }, 200);
    try {
      const rows = await db.prepare('SELECT id, house_id, territory_id, request_id, address_key, summary, status, created_at, created_by, expires_at, keep_state FROM research_notes WHERE house_id = ? AND deleted_at IS NULL AND expires_at > ?')
        .bind(houseId, iso(now)).all();
      const notes = [];
      const access = [];
      const stamp = new Date().toISOString();
      for (const row of (rows.results || [])) {
        const sources = await db.prepare('SELECT kind, url, title, retrieved_at FROM research_sources WHERE note_id = ?').bind(row.id).all();
        access.push(db.prepare('INSERT INTO research_note_access (id, note_id, uid, accessed_at) VALUES (?, ?, ?, ?)')
          .bind(newId('access'), row.id, authz.uid, stamp));
        notes.push(Object.assign({}, row, { sources: sources.results || [] }));
      }
      if (access.length) {
        try {
          await db.batch(access);
        } catch (err) {
          return d1Failure(err);
        }
      }
      return json({ notes, enabled: true }, 200);
    } catch (err) {
      return d1Failure(err);
    }
  }

  const del = url.pathname.match(/^\/api\/research\/notes\/([^/]+)$/);
  if (del && request.method === 'DELETE') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    if (limited(request, authz.uid, now)) return json({ error: 'Too many requests' }, 429);
    if (!db) return json({ error: 'research disabled' }, 503);
    let noteId;
    try {
      noteId = decodeURIComponent(del[1]);
    } catch (e) {
      return json({ error: 'Invalid note id' }, 400);
    }
    try {
      const found = await db.prepare('SELECT id, house_id, territory_id FROM research_notes WHERE id = ?').bind(noteId).first();
      if (!found) return json({ error: 'Not found' }, 404);
      const territoryId = found.territory_id || await noteTerritoryId(found, authz.token, options.fetchImpl);
      if (!(await territoryLeader(authz.uid, authz.profile, territoryId, authz.token, options.fetchImpl))) {
        return json({ error: 'Leaders only' }, 403);
      }
      const stamp = new Date().toISOString();
      try {
        await db.batch([
          db.prepare('DELETE FROM research_sources WHERE note_id = ?').bind(noteId),
          db.prepare('DELETE FROM research_notes WHERE id = ?').bind(noteId),
          db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(newId('audit'), 'delete', authz.uid, noteId, found.house_id, stamp, 'hard delete'),
        ]);
      } catch (err) {
        return d1Failure(err);
      }
      return json({ ok: true }, 200);
    } catch (err) {
      return d1Failure(err);
    }
  }

  const retention = await handleRetention(request, env, options, url, db, now);
  if (retention) return retention;

  return json({ error: 'Not found' }, 404);
}

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const CONTACT_OUTCOMES = new Set(['talked_good', 'talked_bad', 'follow_up']);
const SWEEP_LIMIT = 40;

function promptWindowMs(env) {
  const days = Number(env && env.RESEARCH_PROMPT_DAYS);
  const use = Number.isFinite(days) && days > 0 && days < 30 ? days : 7;
  return use * 24 * 60 * 60 * 1000;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

async function requireApproved(request, options) {
  const token = bearer(request);
  let verified = null;
  try {
    verified = await verifyFirebaseIdToken(token, options);
  } catch (e) {
    return { error: json({ error: 'Sign in required' }, 401) };
  }
  if (!verified) return { error: json({ error: 'Sign in required' }, 401) };
  const profile = await readCallerProfile(verified.uid, token, options && options.fetchImpl);
  if (!profile || !profile.approved) return { error: json({ error: 'Approved members only' }, 403) };
  return { uid: verified.uid, token, profile };
}

async function listFirestore(collectionPath, idToken, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const out = [];
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents/' + collectionPath + '?pageSize=100' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    const res = await doFetch(url, { headers: { Authorization: 'Bearer ' + idToken } });
    if (!res.ok) return null;
    const body = await res.json();
    (body.documents || []).forEach((doc) => {
      const fields = (doc && doc.fields) || {};
      const row = { id: String(doc.name || '').split('/').pop() };
      Object.keys(fields).forEach((key) => { row[key] = firestoreValue(fields[key]); });
      out.push(row);
    });
    if (!body.nextPageToken) return out;
    pageToken = body.nextPageToken;
  }
  return out;
}

function noteExpired(note, now) {
  return !note || !note.expires_at || note.expires_at <= iso(now);
}

async function houseHasContact(houseId, token, fetchImpl) {
  const visits = await listFirestore('soulWinningHouses/' + encodeURIComponent(houseId) + '/visits', token, fetchImpl);
  if (!visits) return false;
  return visits.some((visit) => CONTACT_OUTCOMES.has(visit.outcome));
}

async function territoryLeader(uid, profile, territoryId, token, fetchImpl) {
  if (profile && profile.role === 'admin') return true;
  if (!territoryId || !isResearchLeader(profile)) return false;
  const territory = await readFirestoreDoc('soulWinningTerritories', territoryId, token, fetchImpl);
  return !!(territory && Array.isArray(territory.assignedUids) && territory.assignedUids.indexOf(uid) !== -1);
}

async function noteTerritoryId(note, token, fetchImpl) {
  if (note.territory_id) return note.territory_id;
  const house = await readFirestoreDoc('soulWinningHouses', note.house_id, token, fetchImpl);
  const ids = house && Array.isArray(house.territoryIds) ? house.territoryIds : [];
  return ids[0] || '';
}

async function hardDeleteNote(db, note, actor, action, detail, stamp) {
  const auditId = action + ':' + note.id + ':' + (note.expires_at || stamp);
  await db.batch([
    db.prepare('DELETE FROM research_sources WHERE note_id = ? AND EXISTS (SELECT 1 FROM research_notes WHERE id = ?)').bind(note.id, note.id),
    db.prepare('DELETE FROM research_notes WHERE id = ?').bind(note.id),
    db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM research_audit WHERE id = ?)')
      .bind(auditId, action, actor, note.id, note.house_id, stamp, detail, auditId),
  ]);
}

async function handleRetention(request, env, options, url, db, now) {
  if (url.pathname === '/api/research/keep-due' && request.method === 'GET') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    if (limited(request, authz.uid, now)) return json({ error: 'Too many requests' }, 429);
    if (!db) return json({ items: [], enabled: false }, 200);
    const stamp = iso(now);
    const promptBefore = iso(now + promptWindowMs(env));
    let notes;
    let requests;
    try {
      notes = await db.prepare('SELECT id, house_id, territory_id, summary, expires_at, keep_state, prompted_at FROM research_notes WHERE deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at > ? AND expires_at <= ?')
        .bind(stamp, promptBefore).all();
      requests = await db.prepare("SELECT id, note_id, house_id, territory_id, requested_by, requested_at, status FROM research_keep_requests WHERE status = 'pending'").all();
    } catch (err) {
      return d1Failure(err);
    }
    const items = [];
    for (const row of (requests.results || [])) {
      const territoryId = row.territory_id || await noteTerritoryId(row, authz.token, options.fetchImpl);
      if (!(await territoryLeader(authz.uid, authz.profile, territoryId, authz.token, options.fetchImpl))) continue;
      items.push({ kind: 'keep_request', id: row.id, noteId: row.note_id, houseId: row.house_id, territoryId, text: 'Keep this research or let it go?' });
    }
    for (const row of (notes.results || [])) {
      const territoryId = row.territory_id || await noteTerritoryId(row, authz.token, options.fetchImpl);
      if (!(await territoryLeader(authz.uid, authz.profile, territoryId, authz.token, options.fetchImpl))) continue;
      items.push({ kind: 'prompt', id: row.id, noteId: row.id, houseId: row.house_id, territoryId, expiresAt: row.expires_at, text: 'Keep this research or let it go?' });
    }
    return json({ items, enabled: true }, 200);
  }

  const keepReq = url.pathname.match(/^\/api\/research\/notes\/([^/]+)\/keep-request$/);
  if (keepReq && request.method === 'POST') {
    const authz = await requireApproved(request, options);
    if (authz.error) return authz.error;
    if (limited(request, authz.uid, now)) return json({ error: 'Too many requests' }, 429);
    if (!db) return json({ error: 'research disabled' }, 503);
    let noteId;
    try { noteId = decodeURIComponent(keepReq[1]); } catch (e) { return json({ error: 'Invalid note id' }, 400); }
    let note;
    try {
      note = await db.prepare('SELECT id, house_id, territory_id, expires_at, keep_state FROM research_notes WHERE id = ?').bind(noteId).first();
    } catch (err) {
      return d1Failure(err);
    }
    if (!note) return json({ error: 'Not found' }, 404);
    if (noteExpired(note, now)) return json({ error: 'Research note expired' }, 410);
    const house = await readFirestoreDoc('soulWinningHouses', note.house_id, authz.token, options.fetchImpl);
    if (!house) return json({ error: 'House not found' }, 404);
    if (!(await houseHasContact(note.house_id, authz.token, options.fetchImpl))) {
      return json({ error: 'Keep research needs a talked or follow-up visit' }, 400);
    }
    let pending;
    try {
      pending = await db.prepare("SELECT id FROM research_keep_requests WHERE note_id = ? AND status = 'pending'").bind(noteId).first();
    } catch (err) {
      return d1Failure(err);
    }
    if (pending) return json({ ok: true, id: pending.id, status: 'pending' }, 200);
    const id = newId('keep');
    const stamp = iso(now);
    const territoryId = note.territory_id || (Array.isArray(house.territoryIds) ? house.territoryIds[0] : '') || null;
    try {
      await db.batch([
        db.prepare('INSERT INTO research_keep_requests (id, note_id, house_id, territory_id, requested_by, requested_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(id, noteId, note.house_id, territoryId, authz.uid, stamp, 'pending'),
        db.prepare("UPDATE research_notes SET keep_state = 'pending' WHERE id = ?").bind(noteId),
        db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(newId('audit'), 'keep_requested', authz.uid, noteId, note.house_id, stamp, 'keep requested'),
      ]);
    } catch (err) {
      return d1Failure(err);
    }
    return json({ ok: true, id, status: 'pending' }, 201);
  }

  const decision = url.pathname.match(/^\/api\/research\/keep-requests\/([^/]+)\/(approve|deny)$/);
  if (decision && request.method === 'POST') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    if (limited(request, authz.uid, now)) return json({ error: 'Too many requests' }, 429);
    if (!db) return json({ error: 'research disabled' }, 503);
    let requestId;
    try { requestId = decodeURIComponent(decision[1]); } catch (e) { return json({ error: 'Invalid request id' }, 400); }
    let row;
    let note;
    try {
      row = await db.prepare('SELECT id, note_id, house_id, territory_id, status, requested_by FROM research_keep_requests WHERE id = ?').bind(requestId).first();
      if (row && row.status === 'pending') {
        note = await db.prepare('SELECT id, house_id, territory_id, expires_at FROM research_notes WHERE id = ?').bind(row.note_id).first();
      }
    } catch (err) {
      return d1Failure(err);
    }
    if (!row || row.status !== 'pending') return json({ error: 'Not found' }, 404);
    if (!note) return json({ error: 'Not found' }, 404);
    if (decision[2] === 'approve' && row.requested_by === authz.uid) return json({ error: 'Leaders only' }, 403);
    if (noteExpired(note, now)) return json({ error: 'Research note expired' }, 410);
    const territoryId = row.territory_id || note.territory_id || await noteTerritoryId(note, authz.token, options.fetchImpl);
    if (!(await territoryLeader(authz.uid, authz.profile, territoryId, authz.token, options.fetchImpl))) {
      return json({ error: 'Leaders only' }, 403);
    }
    const stamp = iso(now);
    const approve = decision[2] === 'approve';
    const expiresAt = approve ? iso(now + RETENTION_MS) : note.expires_at;
    try {
      await db.batch([
        db.prepare('UPDATE research_keep_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = ?')
          .bind(approve ? 'approved' : 'denied', authz.uid, stamp, requestId, 'pending'),
        db.prepare('UPDATE research_notes SET keep_state = ?, expires_at = ?, prompted_at = NULL, prompt_expires_at = NULL WHERE id = ?')
          .bind(approve ? 'kept' : 'none', expiresAt, note.id),
        db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(newId('audit'), approve ? 'keep_approved' : 'keep_denied', authz.uid, note.id, note.house_id, stamp, approve ? expiresAt : 'denied'),
      ]);
    } catch (err) {
      return d1Failure(err);
    }
    return json({ ok: true, expiresAt }, 200);
  }

  const leaderAction = url.pathname.match(/^\/api\/research\/notes\/([^/]+)\/(keep|let-go)$/);
  if (leaderAction && request.method === 'POST') {
    const authz = await requireLeader(request, options);
    if (authz.error) return authz.error;
    if (limited(request, authz.uid, now)) return json({ error: 'Too many requests' }, 429);
    if (!db) return json({ error: 'research disabled' }, 503);
    let noteId;
    try { noteId = decodeURIComponent(leaderAction[1]); } catch (e) { return json({ error: 'Invalid note id' }, 400); }
    let note;
    try {
      note = await db.prepare('SELECT id, house_id, territory_id, expires_at FROM research_notes WHERE id = ?').bind(noteId).first();
    } catch (err) {
      return d1Failure(err);
    }
    if (!note) return json({ error: 'Not found' }, 404);
    const territoryId = note.territory_id || await noteTerritoryId(note, authz.token, options.fetchImpl);
    if (!(await territoryLeader(authz.uid, authz.profile, territoryId, authz.token, options.fetchImpl))) {
      return json({ error: 'Leaders only' }, 403);
    }
    if (leaderAction[2] === 'keep' && noteExpired(note, now)) return json({ error: 'Research note expired' }, 410);
    if (leaderAction[2] === 'keep' && !(await houseHasContact(note.house_id, authz.token, options.fetchImpl))) {
      return json({ error: 'Keep research needs a talked or follow-up visit' }, 400);
    }
    const stamp = iso(now);
    if (leaderAction[2] === 'let-go') {
      try {
        await hardDeleteNote(db, note, authz.uid, 'let_go', 'let go', stamp);
      } catch (err) {
        return d1Failure(err);
      }
      return json({ ok: true }, 200);
    }
    const expiresAt = iso(now + RETENTION_MS);
    try {
      await db.batch([
        db.prepare("UPDATE research_notes SET expires_at = ?, keep_state = 'kept', prompted_at = NULL, prompt_expires_at = NULL WHERE id = ?")
          .bind(expiresAt, noteId),
        db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(newId('audit'), 'keep_approved', authz.uid, noteId, note.house_id, stamp, expiresAt),
      ]);
    } catch (err) {
      return d1Failure(err);
    }
    return json({ ok: true, expiresAt }, 200);
  }

  return null;
}

export async function sweepResearchRetention(env, scheduledTime) {
  if (!env || env.RESEARCH_ENABLED !== 'true' || !env.SOUL_RESEARCH_DB) return { skipped: true };
  const db = env.SOUL_RESEARCH_DB;
  const now = scheduledTime || Date.now();
  const stamp = iso(now);
  const promptBefore = iso(now + promptWindowMs(env));
  const due = await db.prepare('SELECT id, house_id, expires_at FROM research_notes WHERE expires_at IS NOT NULL AND expires_at <= ? LIMIT ?')
    .bind(stamp, SWEEP_LIMIT).all();
  let expired = 0;
  for (const note of (due.results || [])) {
    const pending = await db.prepare("SELECT id, house_id FROM research_keep_requests WHERE note_id = ? AND status = 'pending'").bind(note.id).all();
    for (const row of (pending.results || [])) {
      const auditId = 'request_expired:' + row.id;
      await db.batch([
        db.prepare("UPDATE research_keep_requests SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'").bind(stamp, row.id),
        db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM research_audit WHERE id = ?)')
          .bind(auditId, 'request_expired', 'system', note.id, row.house_id || note.house_id, stamp, 'request expired', auditId),
      ]);
    }
    const auditId = 'expired:' + note.id + ':' + note.expires_at;
    await db.batch([
      db.prepare('INSERT INTO research_audit (id, action, actor, note_id, house_id, at, detail) SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM research_notes WHERE id = ? AND expires_at <= ?) AND NOT EXISTS (SELECT 1 FROM research_audit WHERE id = ?)')
        .bind(auditId, 'expired', 'system', note.id, note.house_id, stamp, 'expired', note.id, stamp, auditId),
      db.prepare('DELETE FROM research_sources WHERE note_id = ? AND EXISTS (SELECT 1 FROM research_notes WHERE id = ? AND expires_at <= ?)').bind(note.id, note.id, stamp),
      db.prepare('DELETE FROM research_notes WHERE id = ? AND expires_at <= ?').bind(note.id, stamp),
    ]);
    expired += 1;
  }
  const prompts = await db.prepare('SELECT id, expires_at FROM research_notes WHERE expires_at IS NOT NULL AND expires_at > ? AND expires_at <= ? AND (prompted_at IS NULL OR prompt_expires_at IS NULL OR prompt_expires_at != expires_at) LIMIT ?')
    .bind(stamp, promptBefore, SWEEP_LIMIT).all();
  let prompted = 0;
  for (const note of (prompts.results || [])) {
    await db.prepare('UPDATE research_notes SET prompted_at = ?, prompt_expires_at = ? WHERE id = ? AND expires_at = ? AND (prompted_at IS NULL OR prompt_expires_at IS NULL OR prompt_expires_at != expires_at)')
      .bind(stamp, note.expires_at, note.id, note.expires_at).run();
    prompted += 1;
  }
  return { skipped: false, expired, prompted };
}
