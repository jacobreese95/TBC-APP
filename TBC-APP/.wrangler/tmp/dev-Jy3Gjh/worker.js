var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
var worker_default = {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runEventReminders(env, controller.scheduledTime).catch((err) => console.error("event reminders failed", err && err.message)));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return json({ ok: true, worker: "tbc-app", hasAssets: !!env.ASSETS }, 200);
    }
    if (url.pathname.startsWith("/api/youtube/")) {
      return proxyYouTube(url, env);
    }
    if (url.pathname === "/api/webster1828" || url.pathname.startsWith("/api/webster1828/")) {
      return proxyWebster1828(url);
    }
    if (url.pathname === "/api/push/send") {
      return handlePushSend(request, env);
    }
    if (url.pathname === "/api/push/run-reminders") {
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      const given = request.headers.get("X-Reminder-Secret") || "";
      if (!env.REMINDER_TRIGGER_SECRET || given !== env.REMINDER_TRIGGER_SECRET) return json({ error: "Forbidden" }, 403);
      try {
        return json(await runEventReminders(env, Date.now()), 200);
      } catch (err) {
        return json({ ok: false, error: err.message }, 502);
      }
    }
    if (url.pathname === "/api/public-events") {
      return handlePublicEvents(request, env, url);
    }
    if (url.pathname === "/api/push/status") {
      return json({ ok: true, configured: !!env.FCM_SERVICE_ACCOUNT, compatMode: String(env.PUSH_COMPAT_MODE || "").toLowerCase() === "true" }, 200);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  }
};
async function proxyWebster1828(url) {
  let word = (url.searchParams.get("word") || "").trim();
  if (!word && url.pathname.startsWith("/api/webster1828/")) {
    word = decodeURIComponent(url.pathname.replace(/^\/api\/webster1828\/?/, "") || "");
  }
  word = word.replace(/[^a-zA-Z'\-\s]/g, " ").trim().split(/\s+/)[0] || "";
  if (!word || word.length > 40) {
    return json({ error: "Missing or invalid word" }, 400);
  }
  const target = "https://webstersdictionary1828.com/Dictionary/" + encodeURIComponent(word);
  try {
    const res = await fetch(target, {
      headers: {
        Accept: "text/html",
        "User-Agent": "TBC-Church-App/1.0 (Bible study; +https://tbc-app.jacobreese95.workers.dev)"
      }
    });
    if (!res.ok) {
      return json(
        { word, found: false, error: "Dictionary lookup failed (" + res.status + ")" },
        200
      );
    }
    const html = await res.text();
    const extracted = extractWebsterDefinition(html, word);
    return json(
      {
        word,
        found: !!extracted.text,
        title: extracted.title || word,
        text: extracted.text || "",
        source: "Webster's 1828"
      },
      200,
      "public, max-age=86400"
    );
  } catch (err) {
    return json(
      { word, found: false, error: err.message || "Webster proxy failed" },
      502
    );
  }
}
__name(proxyWebster1828, "proxyWebster1828");
function extractWebsterDefinition(html, word) {
  const headMatch = html.match(/<h3 class="dictionaryhead">([\s\S]*?)<\/h3>/i);
  const title = headMatch ? headMatch[1].replace(/<[^>]+>/g, "").trim() : word;
  let chunk = "";
  const afterHead = html.split(/<h3 class="dictionaryhead">[\s\S]*?<\/h3>\s*<hr\s*\/?>/i)[1];
  if (afterHead) {
    const colEnd = afterHead.search(/<div class="d-md-none"|<div class="col-md-3"|<\/main>/i);
    chunk = colEnd > 0 ? afterHead.slice(0, colEnd) : afterHead.slice(0, 12e3);
  }
  if (!chunk) {
    const m = html.match(/<div class="col-md-6">([\s\S]*?)<div class="col-md-3/i);
    if (m) chunk = m[1];
  }
  let text = chunk.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<iframe[\s\S]*?<\/iframe>/gi, "").replace(/<a[^>]*>/gi, "").replace(/<\/a>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, " ").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > 2500) {
    text = text.slice(0, 2500).replace(/\s+\S*$/, "") + "\u2026";
  }
  return { title, text };
}
__name(extractWebsterDefinition, "extractWebsterDefinition");
async function proxyYouTube(url, env) {
  const key = env.YOUTUBE_API_KEY;
  if (!key) {
    return json(
      {
        error: {
          message: "YouTube API key is not configured on the server. Add YOUTUBE_API_KEY in Cloudflare Worker secrets."
        }
      },
      500
    );
  }
  const resource = url.pathname.replace(/^\/api\/youtube\/?/, "").split("/")[0];
  const allowed = /* @__PURE__ */ new Set(["search", "videos", "channels", "playlistItems"]);
  if (!resource || !allowed.has(resource)) {
    return json({ error: { message: "Invalid YouTube API path" } }, 400);
  }
  const gUrl = new URL("https://www.googleapis.com/youtube/v3/" + resource);
  url.searchParams.forEach((value, name) => {
    if (name.toLowerCase() === "key") return;
    gUrl.searchParams.set(name, value);
  });
  gUrl.searchParams.set("key", key);
  try {
    const res = await fetch(gUrl.toString(), {
      headers: { Accept: "application/json" }
    });
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": res.ok ? "public, max-age=120" : "no-store"
      }
    });
  } catch (err) {
    return json(
      { error: { message: err.message || "YouTube proxy failed" } },
      502
    );
  }
}
__name(proxyYouTube, "proxyYouTube");
function json(obj, status, cache) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": cache || "no-store",
      "Access-Control-Allow-Origin": "*"
    }
  });
}
__name(json, "json");
var PUSH_PROJECT_ID = "tbc-app-60125";
var PUSH_ROOMS = ["Whole Church", "Music Ministry", "Sentry", "Nursery", "Media"];
function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
__name(b64urlToBytes, "b64urlToBytes");
function bytesToB64url(bytes) {
  let bin = "";
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(bytesToB64url, "bytesToB64url");
function pemToPkcs8(pem) {
  const body = pem.replace(/-----BEGIN [^-]+-----/, "").replace(/-----END [^-]+-----/, "").replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
__name(pemToPkcs8, "pemToPkcs8");
var idTokenKeysCache = { keys: null, exp: 0 };
async function getIdTokenKeys() {
  if (idTokenKeysCache.keys && Date.now() < idTokenKeysCache.exp) return idTokenKeysCache.keys;
  const res = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
  if (!res.ok) throw new Error("Could not fetch Google public keys");
  const jwk = await res.json();
  const cc = res.headers.get("cache-control") || "";
  const m = cc.match(/max-age=(\d+)/);
  idTokenKeysCache = { keys: jwk.keys || [], exp: Date.now() + (m ? parseInt(m[1], 10) : 3600) * 1e3 };
  return idTokenKeysCache.keys;
}
__name(getIdTokenKeys, "getIdTokenKeys");
async function verifyFirebaseIdToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  } catch (e) {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;
  const keys = await getIdTokenKeys();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1e3);
  if (payload.aud !== PUSH_PROJECT_ID || payload.iss !== "https://securetoken.google.com/" + PUSH_PROJECT_ID) return null;
  if (!payload.sub || typeof payload.sub !== "string") return null;
  if (!(payload.exp > now) || !(payload.iat <= now + 300)) return null;
  return payload;
}
__name(verifyFirebaseIdToken, "verifyFirebaseIdToken");
var saTokenCache = { token: null, exp: 0 };
async function getServiceAccountToken(sa) {
  if (saTokenCache.token && Date.now() < saTokenCache.exp) return saTokenCache.token;
  const now = Math.floor(Date.now() / 1e3);
  const header = bytesToB64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = bytesToB64url(new TextEncoder().encode(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  })));
  const key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(header + "." + claims));
  const assertion = header + "." + claims + "." + bytesToB64url(sig);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + assertion
  });
  const j = await res.json();
  if (!res.ok || !j.access_token) throw new Error("Service account token exchange failed: " + (j.error || res.status));
  saTokenCache = { token: j.access_token, exp: Date.now() + ((j.expires_in || 3600) - 120) * 1e3 };
  return j.access_token;
}
__name(getServiceAccountToken, "getServiceAccountToken");
var FS_BASE = "https://firestore.googleapis.com/v1/projects/" + PUSH_PROJECT_ID + "/databases/(default)/documents";
function fsDecode(v) {
  if (v == null) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return parseInt(v.integerValue, 10);
  if ("doubleValue" in v) return v.doubleValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fsDecode);
  if ("mapValue" in v) {
    const o = {};
    const f = v.mapValue.fields || {};
    Object.keys(f).forEach((k) => {
      o[k] = fsDecode(f[k]);
    });
    return o;
  }
  return null;
}
__name(fsDecode, "fsDecode");
function fsDoc(d) {
  const o = { id: (d.name || "").split("/").pop(), _path: (d.name || "").split("/documents/")[1] };
  const f = d.fields || {};
  Object.keys(f).forEach((k) => {
    o[k] = fsDecode(f[k]);
  });
  return o;
}
__name(fsDoc, "fsDoc");
async function fsGet(path, tok) {
  const res = await fetch(FS_BASE + "/" + path, { headers: { Authorization: "Bearer " + tok } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Firestore get " + path + " failed: " + res.status);
  return fsDoc(await res.json());
}
__name(fsGet, "fsGet");
async function fsListAll(path, tok) {
  const out = [];
  let pageToken = "";
  do {
    const res = await fetch(FS_BASE + "/" + path + "?pageSize=300" + (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""), { headers: { Authorization: "Bearer " + tok } });
    if (res.status === 404) return out;
    if (!res.ok) throw new Error("Firestore list " + path + " failed: " + res.status);
    const j = await res.json();
    (j.documents || []).forEach((d) => out.push(fsDoc(d)));
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}
__name(fsListAll, "fsListAll");
async function fsRunQuery(structuredQuery, tok) {
  const res = await fetch(FS_BASE + ":runQuery", {
    method: "POST",
    headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
    body: JSON.stringify({ structuredQuery })
  });
  if (!res.ok) throw new Error("Firestore query failed: " + res.status);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => fsDoc(r.document));
}
__name(fsRunQuery, "fsRunQuery");
async function fsDelete(path, tok) {
  await fetch(FS_BASE + "/" + path, { method: "DELETE", headers: { Authorization: "Bearer " + tok } }).catch(() => {
  });
}
__name(fsDelete, "fsDelete");
function isApproved(u) {
  return !!u && u.approved !== false;
}
__name(isApproved, "isApproved");
function roleOf(u) {
  return String(u && u.role || "").toLowerCase();
}
__name(roleOf, "roleOf");
async function tokensForUser(uid, tok, compat, userDoc) {
  if (compat) {
    const u = userDoc || await fsGet("users/" + uid, tok);
    const map = u && u.fcmTokens || {};
    return Object.keys(map).map((id) => ({ token: map[id] && map[id].token, path: null, uid, id })).filter((t) => t.token);
  }
  const docs = await fsListAll("users/" + uid + "/fcmTokens", tok);
  return docs.map((d) => ({ token: d.token, path: "users/" + uid + "/fcmTokens/" + d.id, uid })).filter((t) => t.token);
}
__name(tokensForUser, "tokensForUser");
async function sendFcm(tok, message) {
  const res = await fetch("https://fcm.googleapis.com/v1/projects/" + PUSH_PROJECT_ID + "/messages:send", {
    method: "POST",
    headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
    body: JSON.stringify({ message })
  });
  let j = {};
  try {
    j = await res.json();
  } catch (e) {
  }
  return { ok: res.ok, status: res.status, error: j.error || null };
}
__name(sendFcm, "sendFcm");
async function handlePushSend(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS" } });
  }
  if (request.method !== "POST") return json({ error: "POST only" }, 405);
  const authz = request.headers.get("Authorization") || "";
  const idToken = authz.startsWith("Bearer ") ? authz.slice(7) : "";
  let claims = null;
  try {
    claims = await verifyFirebaseIdToken(idToken);
  } catch (e) {
    claims = null;
  }
  if (!claims) return json({ ok: false, error: "Invalid or missing Firebase ID token" }, 401);
  const senderUid = claims.sub;
  let body = {};
  try {
    body = await request.json();
  } catch (e) {
    return json({ ok: false, error: "Invalid JSON" }, 400);
  }
  const kind = String(body.kind || "");
  if (!["dm", "chat", "event"].includes(kind)) return json({ ok: false, error: "Unknown kind" }, 400);
  if (!env.FCM_SERVICE_ACCOUNT) {
    return json({ ok: true, configured: false, sent: 0, reason: "FCM_SERVICE_ACCOUNT secret is not set" }, 200);
  }
  let sa;
  try {
    sa = JSON.parse(env.FCM_SERVICE_ACCOUNT);
  } catch (e) {
    return json({ ok: false, configured: false, error: "FCM_SERVICE_ACCOUNT is not valid JSON" }, 500);
  }
  const compat = String(env.PUSH_COMPAT_MODE || "").toLowerCase() === "true";
  try {
    const tok = await getServiceAccountToken(sa);
    const sender = await fsGet("users/" + senderUid, tok);
    if (!isApproved(sender)) return json({ ok: false, error: "Sender is not an approved member" }, 403);
    const senderName = sender && (sender.name || sender.email) || "A member";
    let recipients = [];
    let title = "TBC Church App", text = "", link = "/index.html";
    if (kind === "dm") {
      const toUid = String(body.toUid || "");
      const cid = String(body.cid || "");
      if (!toUid || !cid || cid !== [senderUid, toUid].sort().join("__")) return json({ ok: false, error: "Bad conversation" }, 400);
      let exists = false;
      if (compat) {
        const m = await fsGet("messages/" + encodeURIComponent(String(body.messageId || "")), tok);
        exists = !!m && m.kind === "dm" && m.senderId === senderUid && m.cid === cid;
      } else {
        const m = await fsGet("conversations/" + encodeURIComponent(cid) + "/messages/" + encodeURIComponent(String(body.messageId || "")), tok);
        exists = !!m && m.senderId === senderUid;
      }
      if (!exists) return json({ ok: false, error: "Message not found" }, 404);
      recipients = [toUid];
      title = senderName;
      text = "Sent you a message";
      link = "/messages.html?to=" + encodeURIComponent(senderUid);
    } else if (kind === "chat") {
      const room = String(body.room || "");
      if (!PUSH_ROOMS.includes(room)) return json({ ok: false, error: "Unknown room" }, 400);
      const users = await fsRunQuery({ from: [{ collectionId: "users" }], where: { fieldFilter: { field: { fieldPath: "approved" }, op: "EQUAL", value: { booleanValue: true } } } }, tok);
      recipients = users.filter((u) => {
        if (u.id === senderUid) return false;
        if (room === "Whole Church" || roleOf(u) === "admin") return true;
        return Array.isArray(u.ministries) && u.ministries.includes(room);
      }).map((u) => u.id);
      title = room + (body.prayer ? " \xB7 Prayer request" : "");
      text = senderName + (body.prayer ? " posted a prayer request" : " posted in " + room);
      link = "/chat-room.html?room=" + encodeURIComponent(room);
    } else if (kind === "event") {
      const ev = await fsGet("events/" + encodeURIComponent(String(body.eventId || "")), tok);
      if (!ev) return json({ ok: false, error: "Event not found" }, 404);
      const isAdmin = roleOf(sender) === "admin";
      const leaderOf = Array.isArray(sender.leaderOf) ? sender.leaderOf : [];
      if (!isAdmin && !(roleOf(sender) === "leader" && leaderOf.includes(ev.ministry)) && ev.createdByUid !== senderUid) {
        return json({ ok: false, error: "Not allowed to announce this event" }, 403);
      }
      const users = await fsRunQuery({ from: [{ collectionId: "users" }], where: { fieldFilter: { field: { fieldPath: "approved" }, op: "EQUAL", value: { booleanValue: true } } } }, tok);
      recipients = users.filter((u) => {
        if (u.id === senderUid) return false;
        if (!ev.ministry || ev.ministry === "Whole Church" || roleOf(u) === "admin") return true;
        return Array.isArray(u.ministries) && u.ministries.includes(ev.ministry);
      }).map((u) => u.id);
      title = "New event: " + (ev.title || ev.groupName || "Church event");
      text = (ev.ministry || "") + (ev.date ? " \xB7 " + ev.date : "") + (ev.recurrence ? " (repeats)" : "");
      link = "/calendar.html";
    }
    let sent = 0, failed = 0, pruned = 0;
    const targets = [];
    for (const uid of recipients.slice(0, 500)) {
      const ts = await tokensForUser(uid, tok, compat);
      ts.forEach((t) => targets.push(t));
    }
    for (const t of targets) {
      const r = await sendFcm(tok, {
        token: t.token,
        notification: { title: String(title).slice(0, 120), body: String(text).slice(0, 200) },
        data: { link, kind },
        webpush: { fcm_options: { link }, headers: { Urgency: "high" } }
      });
      if (r.ok) sent++;
      else {
        failed++;
        const code = r.error && (r.error.status || "");
        if (r.status === 404 || code === "NOT_FOUND" || code === "UNREGISTERED") {
          if (t.path) {
            await fsDelete(t.path, tok);
            pruned++;
          } else if (compat && t.id) {
            const mask = "updateMask.fieldPaths=" + encodeURIComponent("fcmTokens." + t.id);
            await fetch(FS_BASE + "/users/" + t.uid + "?" + mask, {
              method: "PATCH",
              headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
              body: JSON.stringify({ fields: {} })
            }).catch(() => {
            });
            pruned++;
          }
        }
      }
    }
    return json({ ok: true, configured: true, recipients: recipients.length, targets: targets.length, sent, failed, pruned }, 200);
  } catch (err) {
    return json({ ok: false, configured: true, error: err.message || "push failed" }, 502);
  }
}
__name(handlePushSend, "handlePushSend");
var recurrenceModule = { exports: {} };
(function(module) {
  (function(root) {
    "use strict";
    var MAX_ITER = 5e3;
    function pad(n) {
      return String(n).padStart(2, "0");
    }
    __name(pad, "pad");
    function toKey(d) {
      return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
    }
    __name(toKey, "toKey");
    function parseKey(s) {
      var p = String(s || "").split("-");
      if (p.length < 3) return null;
      var d = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)));
      return isNaN(d.getTime()) ? null : d;
    }
    __name(parseKey, "parseKey");
    function addDays(d, n) {
      var x = new Date(d.getTime());
      x.setUTCDate(x.getUTCDate() + n);
      return x;
    }
    __name(addDays, "addDays");
    function daysInMonth(y, m) {
      return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    }
    __name(daysInMonth, "daysInMonth");
    function normalizeRule(r) {
      if (!r || !r.freq || r.freq === "none") return null;
      var freq = String(r.freq);
      if (["daily", "weekly", "monthly"].indexOf(freq) === -1) return null;
      var out = { freq, interval: Math.max(1, Math.min(52, parseInt(r.interval, 10) || 1)) };
      if (freq === "weekly") {
        out.byWeekday = Array.isArray(r.byWeekday) ? r.byWeekday.map(function(x) {
          return parseInt(x, 10);
        }).filter(function(x) {
          return x >= 0 && x <= 6;
        }) : [];
      }
      if (freq === "monthly") {
        out.monthlyMode = r.monthlyMode === "nthWeekday" ? "nthWeekday" : "date";
        if (out.monthlyMode === "nthWeekday") {
          out.nth = parseInt(r.nth, 10) || 1;
          out.weekday = parseInt(r.weekday, 10);
        }
      }
      out.until = r.until && parseKey(r.until) ? String(r.until) : null;
      out.count = r.count ? Math.max(1, parseInt(r.count, 10)) : null;
      return out;
    }
    __name(normalizeRule, "normalizeRule");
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
    __name(nthWeekdayOfMonth, "nthWeekdayOfMonth");
    function occurrenceDates(startKey, rule, limitKey) {
      var start = parseKey(startKey);
      var out = [];
      if (!start || !rule) return out;
      var until = rule.until && (!limitKey || rule.until < limitKey) ? rule.until : limitKey;
      var count = rule.count || Infinity;
      var i, k = 0;
      if (rule.freq === "daily") {
        for (i = 0; i < MAX_ITER; i++) {
          var d = addDays(start, i * rule.interval);
          var key = toKey(d);
          if (until && key > until) break;
          out.push(key);
          if (out.length >= count) break;
        }
      } else if (rule.freq === "weekly") {
        var days = rule.byWeekday && rule.byWeekday.length ? rule.byWeekday.slice().sort() : [start.getUTCDay()];
        var weekStart = addDays(start, -start.getUTCDay());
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
      } else if (rule.freq === "monthly") {
        var y0 = start.getUTCFullYear(), m0 = start.getUTCMonth();
        for (i = 0; i < MAX_ITER; i++) {
          var mm = m0 + i * rule.interval;
          var y = y0 + Math.floor(mm / 12), m = mm % 12;
          var occ = null;
          if (rule.monthlyMode === "nthWeekday") {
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
    __name(occurrenceDates, "occurrenceDates");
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
    __name(lastPossibleDate, "lastPossibleDate");
    function expandEvent(ev, rangeStart, rangeEnd) {
      var rule = normalizeRule(ev.recurrence);
      if (!rule) {
        if (ev.date && ev.date >= rangeStart && ev.date <= rangeEnd) return [ev];
        return [];
      }
      var rs = parseKey(rangeStart), re = parseKey(rangeEnd);
      var wideStart = rs ? toKey(addDays(rs, -62)) : rangeStart;
      var wideEnd = re ? toKey(addDays(re, 62)) : rangeEnd;
      var dates = occurrenceDates(ev.date, rule, wideEnd);
      var exceptions = ev.exceptions || {};
      var out = [];
      dates.forEach(function(orig) {
        if (orig < wideStart) return;
        var ex = exceptions[orig];
        if (ex && ex.cancelled) return;
        var inst = Object.assign({}, ev);
        inst.seriesId = ev.id;
        inst.occurrenceDate = orig;
        inst.isRecurring = true;
        inst.id = ev.id + "@" + orig;
        inst.date = orig;
        if (ex) {
          Object.keys(ex).forEach(function(k) {
            if (k !== "cancelled") inst[k] = ex[k];
          });
          inst.isException = true;
        }
        if (inst.date >= rangeStart && inst.date <= rangeEnd) out.push(inst);
      });
      return out;
    }
    __name(expandEvent, "expandEvent");
    function expandAll(events, rangeStart, rangeEnd) {
      var out = [];
      (events || []).forEach(function(ev) {
        out = out.concat(expandEvent(ev, rangeStart, rangeEnd));
      });
      out.sort(function(a, b) {
        return String(a.date).localeCompare(String(b.date)) || String(a.time || "").localeCompare(String(b.time || ""));
      });
      return out;
    }
    __name(expandAll, "expandAll");
    function describe(rule, startKey) {
      rule = normalizeRule(rule);
      if (!rule) return "";
      var names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      var s = "";
      if (rule.freq === "daily") s = rule.interval === 1 ? "Daily" : "Every " + rule.interval + " days";
      if (rule.freq === "weekly") s = (rule.interval === 1 ? "Weekly" : "Every " + rule.interval + " weeks") + (rule.byWeekday && rule.byWeekday.length ? " on " + rule.byWeekday.map(function(d) {
        return names[d];
      }).join(", ") : "");
      if (rule.freq === "monthly") {
        var nthNames = { 1: "first", 2: "second", 3: "third", 4: "fourth", "-1": "last" };
        s = rule.interval === 1 ? "Monthly" : "Every " + rule.interval + " months";
        if (rule.monthlyMode === "nthWeekday") s += " on the " + (nthNames[rule.nth] || rule.nth) + " " + names[rule.weekday];
        else if (startKey) s += " on day " + parseInt(startKey.slice(8), 10);
      }
      if (rule.until) s += ", until " + rule.until;
      else if (rule.count) s += ", " + rule.count + " times";
      return s;
    }
    __name(describe, "describe");
    var api = {
      normalizeRule,
      occurrenceDates,
      expandEvent,
      expandAll,
      lastPossibleDate,
      describe,
      parseKey,
      toKey
    };
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    root.TBCRecurrence = api;
  })(typeof window !== "undefined" ? window : globalThis);
})(recurrenceModule);
function loadRecurrence() {
  return recurrenceModule.exports && recurrenceModule.exports.expandEvent ? recurrenceModule.exports : null;
}
__name(loadRecurrence, "loadRecurrence");
function publicSafeEvent(ev) {
  const out = {
    id: ev.id,
    title: ev.title || ev.groupName || "Church event",
    date: ev.date || "",
    time: ev.time || null,
    ministry: ev.ministry || "Whole Church",
    description: ev.description || ""
  };
  if (ev.recurrence) out.recurrence = ev.recurrence;
  if (ev.exceptions) {
    const ex = {};
    Object.keys(ev.exceptions).forEach((k) => {
      const e = ev.exceptions[k] || {};
      ex[k] = { cancelled: !!e.cancelled };
      ["date", "time", "title", "description"].forEach((f) => {
        if (e[f] !== void 0) ex[k][f] = e[f];
      });
    });
    out.exceptions = ex;
  }
  return out;
}
__name(publicSafeEvent, "publicSafeEvent");
function isPublicEvent(ev) {
  if (typeof ev.public === "boolean") return ev.public;
  return (ev.ministry || "Whole Church") === "Whole Church";
}
__name(isPublicEvent, "isPublicEvent");
async function handlePublicEvents(request, env, url) {
  if (!env.FCM_SERVICE_ACCOUNT) {
    return json({ ok: true, configured: false, events: [], reason: "Server credentials not configured; public reads need firestore.rules to allow public events" }, 200);
  }
  let sa;
  try {
    sa = JSON.parse(env.FCM_SERVICE_ACCOUNT);
  } catch (e) {
    return json({ ok: false, error: "Server credentials invalid" }, 500);
  }
  try {
    const tok = await getServiceAccountToken(sa);
    const all = await fsListAll("events", tok);
    const events = all.filter(isPublicEvent).map(publicSafeEvent);
    return json({ ok: true, configured: true, events }, 200, "public, max-age=60");
  } catch (err) {
    return json({ ok: false, error: err.message || "failed" }, 502);
  }
}
__name(handlePublicEvents, "handlePublicEvents");
function chicagoParts(date) {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = {};
  fmt.formatToParts(date).forEach((x) => {
    p[x.type] = x.value;
  });
  return p;
}
__name(chicagoParts, "chicagoParts");
function chicagoToUtcMs(dateKey, timeStr) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mi] = (timeStr || "09:00").split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mi);
  for (let i = 0; i < 3; i++) {
    const p = chicagoParts(new Date(guess));
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
    const diff = Date.UTC(y, m - 1, d, hh, mi) - asUtc;
    if (!diff) break;
    guess += diff;
  }
  return guess;
}
__name(chicagoToUtcMs, "chicagoToUtcMs");
async function fsCreate(path, fields, tok) {
  const docId = path.split("/").pop();
  const coll = path.split("/").slice(0, -1).join("/");
  const res = await fetch(FS_BASE + "/" + (coll ? coll : "") + "?documentId=" + encodeURIComponent(docId), {
    method: "POST",
    headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
    body: JSON.stringify({ fields })
  });
  return res.ok;
}
__name(fsCreate, "fsCreate");
async function runEventReminders(env, scheduledTime) {
  const started = new Date(scheduledTime || Date.now());
  if (!env.FCM_SERVICE_ACCOUNT) {
    console.log("event reminders skipped: FCM_SERVICE_ACCOUNT not set", started.toISOString());
    return { configured: false, sent: 0 };
  }
  const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT);
  const tok = await getServiceAccountToken(sa);
  const compat = String(env.PUSH_COMPAT_MODE || "").toLowerCase() === "true";
  const R = loadRecurrence();
  const nowMs = started.getTime();
  const todayKey = (() => {
    const p = chicagoParts(started);
    return p.year + "-" + p.month + "-" + p.day;
  })();
  const horizonKey = (() => {
    const p = chicagoParts(new Date(nowMs + 3 * 864e5));
    return p.year + "-" + p.month + "-" + p.day;
  })();
  const [events, users] = await Promise.all([fsListAll("events", tok), fsListAll("users", tok)]);
  const subs = users.filter((u) => isApproved(u) && u.reminderPrefs && u.reminderPrefs.enabled);
  if (!subs.length) return { configured: true, sent: 0, subscribers: 0 };
  let instances = [];
  events.forEach((ev) => {
    if (!ev.date) return;
    if (R && ev.recurrence) instances = instances.concat(R.expandEvent(ev, todayKey, horizonKey).map((i) => Object.assign({}, i, { seriesId: ev.id })));
    else if (ev.date >= todayKey && ev.date <= horizonKey) instances.push(Object.assign({}, ev, { seriesId: ev.id, occurrenceDate: ev.date }));
  });
  let sent = 0, skipped = 0, failed = 0;
  const tokenCache = {};
  for (const inst of instances) {
    const startMs = chicagoToUtcMs(inst.date, inst.time || "09:00");
    for (const u of subs) {
      const prefs = u.reminderPrefs || {};
      const wants = prefs.allPublic ? isPublicEvent(inst) : Array.isArray(prefs.eventIds) && prefs.eventIds.includes(inst.seriesId) || Array.isArray(prefs.ministries) && prefs.ministries.includes(inst.ministry || "Whole Church");
      if (!wants) continue;
      const offsets = Array.isArray(prefs.offsets) && prefs.offsets.length ? prefs.offsets : [1440];
      for (const offRaw of offsets) {
        const off = parseInt(offRaw, 10);
        if (!(off > 0)) continue;
        const fireAt = startMs - off * 6e4;
        if (!(fireAt <= nowMs && fireAt > nowMs - 15 * 6e4)) continue;
        if (startMs <= nowMs) continue;
        const logId = [inst.seriesId, inst.occurrenceDate || inst.date, off, u.id].join("_").replace(/[^A-Za-z0-9_\-]/g, "-");
        const created = await fsCreate("pushReminderLog/" + logId, {
          eventId: { stringValue: String(inst.seriesId) },
          occurrenceDate: { stringValue: String(inst.occurrenceDate || inst.date) },
          offsetMinutes: { integerValue: String(off) },
          uid: { stringValue: String(u.id) },
          sentAt: { timestampValue: (/* @__PURE__ */ new Date()).toISOString() }
        }, tok);
        if (!created) {
          skipped++;
          continue;
        }
        if (!tokenCache[u.id]) tokenCache[u.id] = await tokensForUser(u.id, tok, compat, u);
        const when = off >= 1440 ? Math.round(off / 1440) + " day" + (off >= 2880 ? "s" : "") + " away" : off >= 60 ? Math.round(off / 60) + " hour" + (off >= 120 ? "s" : "") + " away" : off + " min away";
        for (const t of tokenCache[u.id]) {
          const r = await sendFcm(tok, {
            token: t.token,
            notification: { title: "Reminder: " + (inst.title || inst.groupName || "Church event"), body: when + (inst.date ? " \xB7 " + inst.date : "") + (inst.time ? " " + inst.time : "") },
            data: { link: "/events.html", kind: "reminder" },
            webpush: { fcm_options: { link: "/events.html" } }
          });
          if (r.ok) sent++;
          else failed++;
        }
      }
    }
  }
  const summary = { configured: true, subscribers: subs.length, instances: instances.length, sent, skipped, failed };
  console.log("event reminders", JSON.stringify(summary));
  return summary;
}
__name(runEventReminders, "runEventReminders");

// ../../tbc-loadtest/tools/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../tbc-loadtest/tools/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-VEmcNB/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../../tbc-loadtest/tools/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-VEmcNB/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=worker.js.map
